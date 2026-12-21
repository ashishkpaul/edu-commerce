import { createServer, IncomingMessage, Server, ServerResponse } from 'node:http';
import { createServer as createSecureServer } from 'node:https';
import { AddressInfo } from 'node:net';
import { createHash, randomUUID } from 'node:crypto';

/**
 * A small in-process S3-compatible server for tests (path-style addressing). It implements only what Vendure's
 * S3 strategy and `@aws-sdk/lib-storage` use: HeadBucket, CreateBucket, Put/Get/Head/DeleteObject and the
 * multipart upload calls. It checks the access key in the signature header but not the signature itself.
 */
export interface FakeS3Options {
    bucket: string;
    accessKeyId: string;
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
}

export interface RecordedRequest {
    method: string;
    path: string;
    query: string;
    headers: Record<string, string | string[] | undefined>;
}

export class FakeS3Server {
    readonly objects = new Map<string, { body: Buffer; contentType?: string }>();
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
        if (!authorization.startsWith(`AWS4-HMAC-SHA256 Credential=${this.options.accessKeyId}/`)) {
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
            this.objects.set(key, { body, contentType: req.headers['content-type'] });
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
            res.setHeader('etag', `"${createHash('md5').update(object.body).digest('hex')}"`);
            return void res.end(method === 'GET' ? object.body : undefined);
        }
        if (method === 'DELETE') {
            this.objects.delete(key);
            res.statusCode = 204;
            return void res.end();
        }
        return this.error(res, 405, 'MethodNotAllowed');
    }

    /** Content type announced when a multipart upload started, kept for the completed object. */
    private readonly pendingContentType = new Map<string, string | undefined>();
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
