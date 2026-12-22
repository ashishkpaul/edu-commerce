import { createServer, IncomingMessage, Server, ServerResponse } from 'node:http';
import { createServer as createSecureServer } from 'node:https';
import { AddressInfo } from 'node:net';
import { createHash, createHmac, randomUUID } from 'node:crypto';

/**
 * A small in-process S3-compatible server for tests (path-style addressing). It implements only what Vendure's
 * S3 strategy and `@aws-sdk/lib-storage` use: HeadBucket, CreateBucket, Put/Get/Head/DeleteObject and the
 * multipart upload calls. It checks the access key in the signature header but not the signature itself.
 */
export interface FakeS3Options {
    bucket: string;
    accessKeyId: string;
    /** When set, the SigV4 signature is verified (a wrong secret, or a path signed differently than sent, is refused). */
    secretAccessKey?: string;
    /** What `HeadBucket` answers: 200 (default), 403 (credential may not inspect it) or 404. */
    headBucketStatus?: 200 | 403 | 404;
    /** Refuse `CreateBucket` (default true, like a credential without bucket-creation rights). */
    denyCreateBucket?: boolean;
    /** Reject requests that carry newer SDK checksum features, like some S3-compatible providers do. */
    rejectChecksumFeatures?: boolean;
    /** Serve https with this certificate (for a local boot of the real server, whose endpoint check requires https). */
    tls?: { key: string; cert: string };
    /** Fixed listening port; a random free port by default. */
    port?: number;
    /** Answer unsigned GET/HEAD requests (a bucket that was made public by mistake). Default false. */
    allowAnonymousRead?: boolean;
    /** Answer every unsigned request with this status (a provider that hides private objects behind a 404). */
    unsignedStatus?: number;
    /** Announce the full length on GET but cut the connection halfway (an interrupted download). */
    truncateGets?: boolean;
}

export interface RecordedRequest {
    method: string;
    path: string;
    query: string;
    headers: Record<string, string | string[] | undefined>;
}

export class FakeS3Server {
    readonly objects = new Map<string, { body: Buffer; contentType?: string; metadata?: Record<string, string> }>();
    readonly requests: RecordedRequest[] = [];
    private readonly uploads = new Map<string, Map<number, Buffer>>();
    private server!: Server;
    endpoint = '';

    constructor(readonly options: FakeS3Options) {}

    async start(): Promise<void> {
        const listener = (req: IncomingMessage, res: ServerResponse) => {
            void this.handle(req, res).catch(() => {
                res.statusCode = 500;
                res.end();
            });
        };
        this.server = this.options.tls ? createSecureServer(this.options.tls, listener) : createServer(listener);
        await new Promise<void>(resolve => this.server.listen(this.options.port ?? 0, '127.0.0.1', resolve));
        this.endpoint = `${this.options.tls ? 'https' : 'http'}://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    }

    async stop(): Promise<void> {
        await new Promise<void>(resolve => this.server.close(() => resolve()));
    }

    count(method: string, predicate: (r: RecordedRequest) => boolean = () => true): number {
        return this.requests.filter(r => r.method === method && predicate(r)).length;
    }

    private xml(res: ServerResponse, status: number, body: string): void {
        res.statusCode = status;
        res.setHeader('content-type', 'application/xml');
        res.end(`<?xml version="1.0" encoding="UTF-8"?>${body}`);
    }

    private error(res: ServerResponse, status: number, code: string): void {
        this.xml(res, status, `<Error><Code>${code}</Code><Message>${code}</Message></Error>`);
    }

    private async readBody(req: IncomingMessage): Promise<Buffer> {
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(chunk as Buffer);
        const raw = Buffer.concat(chunks);
        const streaming = String(req.headers['x-amz-content-sha256'] ?? '').startsWith('STREAMING-') ||
            String(req.headers['content-encoding'] ?? '').includes('aws-chunked');
        return streaming ? decodeAwsChunked(raw) : raw;
    }

    private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
        const url = new URL(req.url ?? '/', this.endpoint || 'http://127.0.0.1');
        const method = req.method ?? 'GET';
        this.requests.push({ method, path: url.pathname, query: url.search, headers: { ...req.headers } });

        const authorization = String(req.headers.authorization ?? '');
        const signed = authorization.startsWith(`AWS4-HMAC-SHA256 Credential=${this.options.accessKeyId}/`);
        const anonymousRead = !authorization && this.options.allowAnonymousRead && (method === 'GET' || method === 'HEAD');
        if (signed && this.options.secretAccessKey && !this.signatureMatches(req, authorization, method)) {
            req.resume();
            return this.error(res, 403, 'SignatureDoesNotMatch');
        }
        if (!authorization && this.options.unsignedStatus) {
            req.resume();
            res.statusCode = this.options.unsignedStatus;
            return void res.end();
        }
        if (!signed && !anonymousRead) {
            req.resume();
            return this.error(res, 403, 'InvalidAccessKeyId');
        }
        if (this.options.rejectChecksumFeatures) {
            const usesChecksums = Object.keys(req.headers).some(
                name => name.startsWith('x-amz-checksum-') || name === 'x-amz-sdk-checksum-algorithm' || name === 'x-amz-trailer',
            ) || String(req.headers['content-encoding'] ?? '').includes('aws-chunked');
            if (usesChecksums) {
                req.resume();
                return this.error(res, 400, 'InvalidRequest');
            }
        }

        const segments = decodeURIComponent(url.pathname).split('/').filter((_, index) => index > 0);
        const bucket = segments[0];
        const key = segments.slice(1).join('/');
        if (bucket !== this.options.bucket) {
            req.resume();
            return this.error(res, 404, 'NoSuchBucket');
        }

        if (!key) {
            req.resume();
            if (method === 'GET' && url.searchParams.get('list-type') === '2') {
                const items = [...this.objects.entries()]
                    .sort(([a], [b]) => a.localeCompare(b))
                    .map(([objectKey, object]) => `<Contents><Key>${objectKey.replace(/&/g, '&amp;')}</Key><Size>${object.body.length}</Size></Contents>`)
                    .join('');
                return this.xml(res, 200, `<ListBucketResult><Name>${bucket}</Name><KeyCount>${this.objects.size}</KeyCount><MaxKeys>1000</MaxKeys><IsTruncated>false</IsTruncated>${items}</ListBucketResult>`);
            }
            if (method === 'GET' && url.searchParams.has('uploads')) {
                const prefix = url.searchParams.get('prefix') ?? '';
                const items = [...this.uploadKeys.entries()]
                    .filter(([id, uploadKey]) => this.uploads.has(id) && uploadKey.startsWith(prefix))
                    .map(([id, uploadKey]) => `<Upload><Key>${uploadKey}</Key><UploadId>${id}</UploadId></Upload>`)
                    .join('');
                return this.xml(res, 200, `<ListMultipartUploadsResult><Bucket>${bucket}</Bucket><KeyMarker/><UploadIdMarker/><MaxUploads>1000</MaxUploads><IsTruncated>false</IsTruncated>${items}</ListMultipartUploadsResult>`);
            }
            if (method === 'HEAD') {
                res.statusCode = this.options.headBucketStatus ?? 200;
                return void res.end();
            }
            if (method === 'PUT') {
                return this.error(res, this.options.denyCreateBucket === false ? 200 : 403, 'AccessDenied');
            }
            return this.error(res, 405, 'MethodNotAllowed');
        }

        const uploadId = url.searchParams.get('uploadId');
        if (method === 'POST' && url.searchParams.has('uploads')) {
            req.resume();
            const id = randomUUID();
            this.uploads.set(id, new Map());
            this.uploadKeys.set(id, key);
            this.pendingContentType.set(id, req.headers['content-type']);
            return this.xml(res, 200, `<InitiateMultipartUploadResult><Bucket>${bucket}</Bucket><Key>${key}</Key><UploadId>${id}</UploadId></InitiateMultipartUploadResult>`);
        }
        if (method === 'PUT' && uploadId) {
            const part = this.uploads.get(uploadId);
            if (!part) return this.error(res, 404, 'NoSuchUpload');
            const body = await this.readBody(req);
            part.set(Number(url.searchParams.get('partNumber')), body);
            res.setHeader('etag', `"${createHash('md5').update(body).digest('hex')}"`);
            res.statusCode = 200;
            return void res.end();
        }
        if (method === 'POST' && uploadId) {
            await this.readBody(req);
            const parts = this.uploads.get(uploadId);
            if (!parts) return this.error(res, 404, 'NoSuchUpload');
            const body = Buffer.concat([...parts.entries()].sort(([a], [b]) => a - b).map(([, value]) => value));
            this.objects.set(key, { body, contentType: this.pendingContentType.get(uploadId) });
            this.uploads.delete(uploadId);
            return this.xml(res, 200, `<CompleteMultipartUploadResult><Location>${this.endpoint}/${bucket}/${key}</Location><Bucket>${bucket}</Bucket><Key>${key}</Key><ETag>"done"</ETag></CompleteMultipartUploadResult>`);
        }
        if (method === 'DELETE' && uploadId) {
            req.resume();
            this.uploads.delete(uploadId);
            res.statusCode = 204;
            return void res.end();
        }
        if (method === 'PUT') {
            const body = await this.readBody(req);
            this.objects.set(key, { body, contentType: req.headers['content-type'], metadata: metadataOf(req.headers) });
            res.setHeader('etag', `"${createHash('md5').update(body).digest('hex')}"`);
            res.statusCode = 200;
            return void res.end();
        }
        req.resume();
        const object = this.objects.get(key);
        if (method === 'HEAD' || method === 'GET') {
            if (!object) {
                if (method === 'HEAD') {
                    res.statusCode = 404;
                    return void res.end();
                }
                return this.error(res, 404, 'NoSuchKey');
            }
            res.statusCode = 200;
            res.setHeader('content-length', object.body.length);
            if (object.contentType) res.setHeader('content-type', object.contentType);
            for (const [name, value] of Object.entries(object.metadata ?? {})) res.setHeader(`x-amz-meta-${name}`, value);
            res.setHeader('etag', `"${createHash('md5').update(object.body).digest('hex')}"`);
            if (method === 'GET' && this.options.truncateGets && object.body.length > 1) {
                res.write(object.body.subarray(0, Math.floor(object.body.length / 2)));
                return void setTimeout(() => res.destroy(), 20);
            }
            return void res.end(method === 'GET' ? object.body : undefined);
        }
        if (method === 'DELETE') {
            this.objects.delete(key);
            res.statusCode = 204;
            return void res.end();
        }
        return this.error(res, 405, 'MethodNotAllowed');
    }

    /** Recomputes the AWS Signature Version 4 of the request as S3 does and compares it with the one sent. */
    private signatureMatches(req: IncomingMessage, authorization: string, method: string): boolean {
        const match = /Credential=([^/]+)\/(\d{8})\/([^/]+)\/([^/]+)\/aws4_request, SignedHeaders=([^,]+), Signature=([0-9a-f]+)/.exec(authorization);
        if (!match) return false;
        const [, , date, region, service, signedHeaders, signature] = match;
        const rawUrl = req.url ?? '/';
        const queryStart = rawUrl.indexOf('?');
        const rawPath = queryStart < 0 ? rawUrl : rawUrl.slice(0, queryStart);
        const query = queryStart < 0 ? '' : rawUrl.slice(queryStart + 1);
        const canonicalQuery = query
            .split('&')
            .filter(Boolean)
            .map(pair => (pair.includes('=') ? pair : `${pair}=`))
            .sort()
            .join('&');
        const canonicalHeaders = signedHeaders
            .split(';')
            .map(name => `${name}:${String(req.headers[name] ?? '').trim().replace(/\s+/g, ' ')}\n`)
            .join('');
        const payloadHash = String(req.headers['x-amz-content-sha256'] ?? 'UNSIGNED-PAYLOAD');
        const canonicalRequest = [method, rawPath, canonicalQuery, canonicalHeaders, signedHeaders, payloadHash].join('\n');
        const amzDate = String(req.headers['x-amz-date'] ?? '');
        const stringToSign = ['AWS4-HMAC-SHA256', amzDate, `${date}/${region}/${service}/aws4_request`, createHash('sha256').update(canonicalRequest).digest('hex')].join('\n');
        const hmac = (key: Buffer | string, data: string) => createHmac('sha256', key).update(data).digest();
        const signingKey = hmac(hmac(hmac(hmac(`AWS4${this.options.secretAccessKey}`, date), region), service), 'aws4_request');
        return createHmac('sha256', signingKey).update(stringToSign).digest('hex') === signature;
    }

    /** Content type announced when a multipart upload started, kept for the completed object. */
    private readonly pendingContentType = new Map<string, string | undefined>();
    private readonly uploadKeys = new Map<string, string>();
}

function metadataOf(headers: IncomingMessage['headers']): Record<string, string> {
    const metadata: Record<string, string> = {};
    for (const [name, value] of Object.entries(headers)) {
        if (name.startsWith('x-amz-meta-') && typeof value === 'string') metadata[name.slice('x-amz-meta-'.length)] = value;
    }
    return metadata;
}

/** Decodes the `aws-chunked` framing the SDK uses for streamed bodies (chunk size line, data, CRLF, ..., 0 chunk). */
export function decodeAwsChunked(raw: Buffer): Buffer {
    const parts: Buffer[] = [];
    let offset = 0;
    while (offset < raw.length) {
        const lineEnd = raw.indexOf('\r\n', offset);
        if (lineEnd < 0) break;
        const size = parseInt(raw.subarray(offset, lineEnd).toString('ascii').split(';')[0], 16);
        offset = lineEnd + 2;
        if (!Number.isFinite(size) || size === 0) break;
        parts.push(raw.subarray(offset, offset + size));
        offset += size + 2;
    }
    return Buffer.concat(parts);
}
