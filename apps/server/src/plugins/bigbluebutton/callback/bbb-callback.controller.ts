import { Controller, Get, HttpCode, Query } from '@nestjs/common';
import { RequestContextService } from '@vendure/core';

import { BbbCallbackService } from './bbb-callback.service';

/**
 * Where BBB reports that a meeting ended (`meetingEndedURL`, Task 14.5). Public by nature: BBB sends no login. The
 * HMAC token in the URL is what authorizes it, checked before anything is saved. The answer says nothing about
 * the meeting.
 */
@Controller('webhooks/bbb')
export class BbbCallbackController {
    constructor(
        private readonly callbacks: BbbCallbackService,
        private readonly requestContextService: RequestContextService,
    ) {}

    @Get('meeting-ended')
    @HttpCode(200)
    async meetingEnded(@Query('meetingID') meetingId?: string, @Query('token') token?: string): Promise<{ ok: true }> {
        const ctx = await this.requestContextService.create({ apiType: 'admin' });
        await this.callbacks.ingest(ctx, { meetingId, token });
        return { ok: true };
    }
}
