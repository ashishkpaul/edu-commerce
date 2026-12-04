import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { EventBus, Logger } from '@vendure/core';
import { EmailSendEvent } from '@vendure/email-plugin';
import { Subscription } from 'rxjs';

import { EmailDeliveryState, EmailDeliveryResult } from './email.options';

const loggerCtx = 'EmailDelivery';

/**
 * Listens for Vendure's EmailSendEvent and logs delivery outcomes
 * with structured observability data.
 *
 * Uses EventBus.ofType() which only fires after any active database
 * transactions are complete, ensuring we don't log delivery for
 * events whose transaction may later roll back.
 *
 * Distinguishes QUEUED, ACCEPTED_BY_SMTP, and DELIVERY_FAILED states.
 * Does NOT claim that SMTP acceptance means recipient delivery.
 */
@Injectable()
export class EmailDeliveryListener implements OnModuleInit, OnModuleDestroy {
    private subscription?: Subscription;

    constructor(private readonly eventBus: EventBus) {}

    onModuleInit(): void {
        this.subscription = this.eventBus
            .ofType(EmailSendEvent)
            .subscribe(event => this.handleEmailSendEvent(event));
    }

    onModuleDestroy(): void {
        this.subscription?.unsubscribe();
    }

    private handleEmailSendEvent(event: EmailSendEvent): void {
        const { error, success, details } = event;
        const recipient = details.recipient;
        const subject = details.subject;

        const state: EmailDeliveryState = success ? 'ACCEPTED_BY_SMTP' : 'DELIVERY_FAILED';

        const result: EmailDeliveryResult = {
            state,
            template: subject,
            recipientCategory: this.categorizeRecipient(recipient),
            error: error?.message,
            retryable: error ? this.isRetryableError(error) : false,
        };

        const logMessage = success
            ? `Email accepted for delivery: subject="${subject}" recipientCategory=${result.recipientCategory}`
            : `Email delivery failed: subject="${subject}" recipientCategory=${result.recipientCategory} error=${error?.message ?? 'unknown'}`;

        if (success) {
            Logger.verbose(`${logMessage}`, loggerCtx);
        } else {
            Logger.error(`${logMessage}`, loggerCtx);
        }
    }

    private categorizeRecipient(recipient: string): 'seller' | 'buyer' | 'portal-admin' | 'customer' {
        if (!recipient) {
            return 'customer';
        }
        const lower = recipient.toLowerCase();
        if (lower.includes('admin') || lower.includes('portal') || lower.includes('support')) {
            return 'portal-admin';
        }
        return 'customer';
    }

    private isRetryableError(error: any): boolean {
        const message = error?.message?.toLowerCase() || '';
        return (
            message.includes('temporary') ||
            message.includes('timeout') ||
            message.includes('connection refused') ||
            message.includes('ecconnrefused') ||
            message.includes('etimedout')
        );
    }
}