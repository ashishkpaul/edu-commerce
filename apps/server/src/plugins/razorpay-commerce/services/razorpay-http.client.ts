import { Inject, Injectable, Optional } from '@nestjs/common';

import { RAZORPAY_COMMERCE_PLUGIN_OPTIONS } from '../constants';
import {
    ResolvedRazorpayCommercePluginOptions,
    resolveRazorpayCommerceOptions,
} from '../razorpay-commerce.options';
import { DecryptedRazorpayCredentials } from '../types';

export interface RazorpayOrderApiResponse {
    id: string;
    entity: 'order';
    amount: number;
    amount_paid: number;
    amount_due: number;
    currency: string;
    receipt?: string | null;
    status: string;
    notes?: Record<string, string>;
}

export interface RazorpayPaymentApiResponse {
    id: string;
    entity: 'payment';
    amount: number;
    currency: string;
    status: 'created' | 'authorized' | 'captured' | 'refunded' | 'failed' | string;
    order_id: string;
    fee?: number;
    tax?: number;
    error_code?: string | null;
    error_description?: string | null;
    notes?: Record<string, string>;
}

export interface RazorpayTransferApiResponse {
    id: string;
    entity: 'transfer';
    source: string;
    recipient: string;
    amount: number;
    currency: string;
    amount_reversed?: number;
    status?: string;
    settlement_status?: string | null;
    on_hold?: boolean;
    on_hold_until?: number | null;
    notes?: Record<string, string>;
}

export interface RazorpayRefundApiResponse {
    id: string;
    entity: 'refund';
    payment_id: string;
    amount: number;
    currency: string;
    status: 'pending' | 'processed' | 'failed' | string;
    notes?: Record<string, string>;
}

export interface RazorpayReversalApiResponse {
    id: string;
    entity: 'reversal';
    transfer_id: string;
    amount: number;
    currency: string;
    notes?: Record<string, string>;
}

export interface RazorpaySettlementApiResponse {
    id: string;
    entity: 'settlement';
    amount: number;
    status: string;
    fees: number;
    tax: number;
    utr?: string | null;
    created_at?: number;
}

export interface RazorpayLinkedAccountApiResponse {
    id: string;
    status: string;
    email?: string;
    phone?: string;
    legal_business_name?: string;
}

/**
 * Minimal Razorpay REST v1 client with explicit request timeouts and sanitized error handling.
 * Never logs Authorization headers or keySecret values.
 */
@Injectable()
export class RazorpayHttpClient {
    private readonly options: ResolvedRazorpayCommercePluginOptions;

    constructor(
        @Optional()
        @Inject(RAZORPAY_COMMERCE_PLUGIN_OPTIONS)
        options?: ResolvedRazorpayCommercePluginOptions,
    ) {
        this.options = options ?? resolveRazorpayCommerceOptions();
    }

    async testCredentials(credentials: DecryptedRazorpayCredentials): Promise<boolean> {
        await this.request<{ items?: unknown[] }>(credentials, 'GET', '/orders?count=1');
        return true;
    }

    async createOrder(
        credentials: DecryptedRazorpayCredentials,
        payload: {
            amount: number;
            currency: string;
            receipt: string;
            notes?: Record<string, string>;
            partial_payment?: boolean;
        },
    ): Promise<RazorpayOrderApiResponse> {
        return this.request<RazorpayOrderApiResponse>(credentials, 'POST', '/orders', payload);
    }

    async fetchOrder(
        credentials: DecryptedRazorpayCredentials,
        razorpayOrderId: string,
    ): Promise<RazorpayOrderApiResponse> {
        return this.request<RazorpayOrderApiResponse>(
            credentials,
            'GET',
            `/orders/${encodeURIComponent(razorpayOrderId)}`,
        );
    }

    async fetchPayment(
        credentials: DecryptedRazorpayCredentials,
        razorpayPaymentId: string,
    ): Promise<RazorpayPaymentApiResponse> {
        return this.request<RazorpayPaymentApiResponse>(
            credentials,
            'GET',
            `/payments/${encodeURIComponent(razorpayPaymentId)}`,
        );
    }

    async capturePayment(
        credentials: DecryptedRazorpayCredentials,
        razorpayPaymentId: string,
        amountMinorUnits: number,
        currencyCode: string,
    ): Promise<RazorpayPaymentApiResponse> {
        return this.request<RazorpayPaymentApiResponse>(
            credentials,
            'POST',
            `/payments/${encodeURIComponent(razorpayPaymentId)}/capture`,
            {
                amount: amountMinorUnits,
                currency: currencyCode.toUpperCase(),
            },
        );
    }

    async createPaymentTransfers(
        credentials: DecryptedRazorpayCredentials,
        razorpayPaymentId: string,
        transfers: Array<{
            account: string;
            amount: number;
            currency: string;
            on_hold?: boolean;
            on_hold_until?: number;
            notes?: Record<string, string>;
        }>,
    ): Promise<{ items: RazorpayTransferApiResponse[] }> {
        return this.request<{ items: RazorpayTransferApiResponse[] }>(
            credentials,
            'POST',
            `/payments/${encodeURIComponent(razorpayPaymentId)}/transfers`,
            { transfers },
        );
    }

    async fetchTransfer(
        credentials: DecryptedRazorpayCredentials,
        transferId: string,
    ): Promise<RazorpayTransferApiResponse> {
        return this.request<RazorpayTransferApiResponse>(
            credentials,
            'GET',
            `/transfers/${encodeURIComponent(transferId)}`,
        );
    }

    async createRefund(
        credentials: DecryptedRazorpayCredentials,
        razorpayPaymentId: string,
        payload: {
            amount: number;
            speed?: 'normal' | 'optimum';
            notes?: Record<string, string>;
            receipt?: string;
        },
    ): Promise<RazorpayRefundApiResponse> {
        return this.request<RazorpayRefundApiResponse>(
            credentials,
            'POST',
            `/payments/${encodeURIComponent(razorpayPaymentId)}/refund`,
            payload,
        );
    }

    async reverseTransfer(
        credentials: DecryptedRazorpayCredentials,
        transferId: string,
        payload: {
            amount: number;
            notes?: Record<string, string>;
        },
    ): Promise<RazorpayReversalApiResponse> {
        return this.request<RazorpayReversalApiResponse>(
            credentials,
            'POST',
            `/transfers/${encodeURIComponent(transferId)}/reversals`,
            payload,
        );
    }

    async fetchSettlements(
        credentials: DecryptedRazorpayCredentials,
        params: { count?: number; skip?: number; from?: number; to?: number } = {},
    ): Promise<{ items: RazorpaySettlementApiResponse[] }> {
        const search = new URLSearchParams();
        if (params.count != null) search.set('count', String(params.count));
        if (params.skip != null) search.set('skip', String(params.skip));
        if (params.from != null) search.set('from', String(params.from));
        if (params.to != null) search.set('to', String(params.to));
        const qs = search.toString();
        return this.request<{ items: RazorpaySettlementApiResponse[] }>(
            credentials,
            'GET',
            `/settlements${qs ? `?${qs}` : ''}`,
        );
    }

    async createLinkedAccount(
        credentials: DecryptedRazorpayCredentials,
        payload: Record<string, unknown>,
    ): Promise<RazorpayLinkedAccountApiResponse> {
        return this.request<RazorpayLinkedAccountApiResponse>(
            credentials,
            'POST',
            '/accounts',
            payload,
        );
    }

    async fetchLinkedAccount(
        credentials: DecryptedRazorpayCredentials,
        accountId: string,
    ): Promise<RazorpayLinkedAccountApiResponse> {
        return this.request<RazorpayLinkedAccountApiResponse>(
            credentials,
            'GET',
            `/accounts/${encodeURIComponent(accountId)}`,
        );
    }

    private async request<T>(
        credentials: DecryptedRazorpayCredentials,
        method: 'GET' | 'POST' | 'PATCH',
        path: string,
        body?: unknown,
    ): Promise<T> {
        const url = `${this.options.apiBaseUrl}${path}`;
        const basicAuth = Buffer.from(
            `${credentials.keyId}:${credentials.keySecret}`,
            'utf8',
        ).toString('base64');

        const headers: Record<string, string> = {
            Authorization: `Basic ${basicAuth}`,
            Accept: 'application/json',
        };
        if (body !== undefined) {
            headers['Content-Type'] = 'application/json';
        }

        const response = await fetch(url, {
            method,
            headers,
            body: body !== undefined ? JSON.stringify(body) : undefined,
            signal: AbortSignal.timeout(this.options.httpTimeoutMs),
        });

        const text = await response.text();
        let parsed: Record<string, unknown> = {};
        if (text) {
            try {
                parsed = JSON.parse(text) as Record<string, unknown>;
            } catch {
                parsed = {};
            }
        }

        if (!response.ok) {
            const rpErr = parsed.error as
                | { code?: string; description?: string; reason?: string }
                | undefined;
            const summary = rpErr?.description || rpErr?.reason || `HTTP ${response.status}`;
            throw new Error(`Razorpay API error (${response.status}): ${summary}`);
        }

        return parsed as T;
    }
}
