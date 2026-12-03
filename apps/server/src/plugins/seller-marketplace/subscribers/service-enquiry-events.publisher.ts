import { Injectable } from '@nestjs/common';
import { EventBus, RequestContext } from '@vendure/core';
import crypto from 'crypto';

import {
    ServiceEnquiryBuyerConfirmedEvent,
    ServiceEnquiryBuyerDisputedEvent,
    ServiceEnquiryCompletionReportedEvent,
    ServiceEnquiryCreatedEvent,
} from '../../../contracts';
import { ServiceEnquiry } from '../entities/service-enquiry.entity';

@Injectable()
export class ServiceEnquiryEventsPublisher {
    constructor(private readonly eventBus: EventBus) {}

    publishEnquiryCreated(ctx: RequestContext, enquiry: ServiceEnquiry): void {
        this.eventBus.publish(
            new ServiceEnquiryCreatedEvent(ctx, {
                eventId: crypto.randomUUID(),
                occurredAt: new Date().toISOString(),
                correlationKey: `enquiry:${String(enquiry.id)}`,
                enquiryId: enquiry.id,
                enquiryCode: enquiry.code,
                sellerId: enquiry.sellerId,
                channelId: enquiry.channelId,
                productId: enquiry.productId,
                productVariantId: enquiry.productVariantId ?? null,
                buyerCustomerId: enquiry.buyerCustomerId ?? null,
            }),
        );
    }

    publishCompletionReported(ctx: RequestContext, enquiry: ServiceEnquiry): void {
        this.eventBus.publish(
            new ServiceEnquiryCompletionReportedEvent(ctx, {
                eventId: crypto.randomUUID(),
                occurredAt: new Date().toISOString(),
                correlationKey: `enquiry:${String(enquiry.id)}`,
                enquiryId: enquiry.id,
                enquiryCode: enquiry.code,
                sellerId: enquiry.sellerId,
                channelId: enquiry.channelId,
                productId: enquiry.productId,
                productVariantId: enquiry.productVariantId ?? null,
                buyerCustomerId: enquiry.buyerCustomerId ?? null,
            }),
        );
    }

    publishBuyerConfirmed(ctx: RequestContext, enquiry: ServiceEnquiry): void {
        this.eventBus.publish(
            new ServiceEnquiryBuyerConfirmedEvent(ctx, {
                eventId: crypto.randomUUID(),
                occurredAt: new Date().toISOString(),
                correlationKey: `enquiry:${String(enquiry.id)}`,
                enquiryId: enquiry.id,
                enquiryCode: enquiry.code,
                sellerId: enquiry.sellerId,
                channelId: enquiry.channelId,
                productId: enquiry.productId,
                productVariantId: enquiry.productVariantId ?? null,
                buyerCustomerId: enquiry.buyerCustomerId ?? null,
            }),
        );
    }

    publishBuyerDisputed(ctx: RequestContext, enquiry: ServiceEnquiry): void {
        this.eventBus.publish(
            new ServiceEnquiryBuyerDisputedEvent(ctx, {
                eventId: crypto.randomUUID(),
                occurredAt: new Date().toISOString(),
                correlationKey: `enquiry:${String(enquiry.id)}`,
                enquiryId: enquiry.id,
                enquiryCode: enquiry.code,
                sellerId: enquiry.sellerId,
                channelId: enquiry.channelId,
                productId: enquiry.productId,
                productVariantId: enquiry.productVariantId ?? null,
                buyerCustomerId: enquiry.buyerCustomerId ?? null,
                disputeCategory: enquiry.disputeCategory ?? null,
            }),
        );
    }
}
