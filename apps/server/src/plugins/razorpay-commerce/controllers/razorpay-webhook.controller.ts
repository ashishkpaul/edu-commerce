import { Controller, Headers, HttpCode, Param, Post, Req } from '@nestjs/common';
import type { Request } from 'express';

import { RAZORPAY_EVENT_ID_HEADER, RAZORPAY_SIGNATURE_HEADER } from '../constants';
import { RazorpayWebhookService } from '../services/razorpay-webhook.service';

export interface RequestWithRawBody extends Request {
    rawBody?: Buffer;
}

@Controller('webhooks/razorpay')
export class RazorpayWebhookController {
    constructor(private readonly webhookService: RazorpayWebhookService) {}

    @Post()
    @HttpCode(200)
    async handlePlatformWebhook(
        @Req() req: RequestWithRawBody,
        @Headers(RAZORPAY_SIGNATURE_HEADER) signature?: string,
        @Headers(RAZORPAY_EVENT_ID_HEADER) eventId?: string,
    ): Promise<{ accepted: boolean; deduplicated: boolean }> {
        const rawBody = this.extractRawBody(req);
        const result = await this.webhookService.ingestWebhook({
            scope: 'platform',
            rawBody,
            signature,
            eventId,
        });
        return { accepted: result.accepted, deduplicated: result.deduplicated };
    }

    @Post(':channelToken')
    @HttpCode(200)
    async handleSellerWebhook(
        @Param('channelToken') channelToken: string,
        @Req() req: RequestWithRawBody,
        @Headers(RAZORPAY_SIGNATURE_HEADER) signature?: string,
        @Headers(RAZORPAY_EVENT_ID_HEADER) eventId?: string,
    ): Promise<{ accepted: boolean; deduplicated: boolean }> {
        const rawBody = this.extractRawBody(req);
        const result = await this.webhookService.ingestWebhook({
            scope: 'seller',
            channelToken,
            rawBody,
            signature,
            eventId,
        });
        return { accepted: result.accepted, deduplicated: result.deduplicated };
    }

    private extractRawBody(req: RequestWithRawBody): Buffer {
        if (Buffer.isBuffer(req.rawBody)) {
            return req.rawBody;
        }
        if (Buffer.isBuffer(req.body)) {
            return req.body;
        }
        if (typeof req.body === 'string') {
            return Buffer.from(req.body, 'utf8');
        }
        return Buffer.alloc(0);
    }
}
