import type { NextFunction, Request, Response } from 'express';

/**
 * Preserves the exact raw request bytes on `req.rawBody` for `/webhooks/razorpay*`
 * BEFORE Vendure/Nest JSON body parsing so HMAC-SHA256 verification checks untampered bytes (P6).
 */
export function razorpayWebhookRawBodyMiddleware(
    req: Request & { rawBody?: Buffer },
    res: Response,
    next: NextFunction,
): void {
    const url = req.originalUrl || req.url || '';
    if (!url.startsWith('/webhooks/razorpay')) {
        next();
        return;
    }

    if (Buffer.isBuffer(req.rawBody)) {
        next();
        return;
    }

    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer | string) => {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8'));
    });
    req.on('end', () => {
        const raw = Buffer.concat(chunks);
        req.rawBody = raw;
        if (!req.body) {
            req.body = raw;
        }
        next();
    });
    req.on('error', err => {
        next(err);
    });
}
