import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
    ENQUIRY_STATUS_FILTER_OPTIONS,
    availableEnquiryActions,
    enquiryStatusLabel,
    enquiryStatusVariant,
} from '../../dashboard/pages/service-enquiries/enquiry-presentation';
import { pageDirectory, type DirectorySeller } from '../../dashboard/pages/pickup-profile/platform-pickup-controller';

const read = (rel: string) => readFileSync(join(__dirname, '../../dashboard', rel), 'utf8');

describe('availableEnquiryActions', () => {
    const manager = { canManage: true, canReportCompletion: false };
    const reporter = { canManage: false, canReportCompletion: true };
    const both = { canManage: true, canReportCompletion: true };
    const nobody = { canManage: false, canReportCompletion: false };

    it('offers the same actions the cards offered, status by status', () => {
        expect(availableEnquiryActions('NEW', manager)).toEqual(['acknowledge', 'contacted', 'close']);
        expect(availableEnquiryActions('ACKNOWLEDGED', manager)).toEqual(['contacted', 'convert', 'close']);
        expect(availableEnquiryActions('CONTACTED', manager)).toEqual(['convert', 'close']);
        expect(availableEnquiryActions('CONVERTED', manager)).toEqual(['close']);
        expect(availableEnquiryActions('CLOSED', manager)).toEqual([]);
        expect(availableEnquiryActions('REVIEW_SUBMITTED', manager)).toEqual([]);
    });

    it('offers completion reporting only to users who may report it, and only in the right states', () => {
        expect(availableEnquiryActions('ACKNOWLEDGED', reporter)).toEqual(['reportCompletion']);
        expect(availableEnquiryActions('CONTACTED', reporter)).toEqual(['reportCompletion']);
        expect(availableEnquiryActions('CONVERTED', reporter)).toEqual(['reportCompletion']);
        expect(availableEnquiryActions('NEW', reporter)).toEqual([]);
        expect(availableEnquiryActions('CLOSED', reporter)).toEqual([]);
        expect(availableEnquiryActions('CONVERTED', both)).toEqual(['reportCompletion', 'close']);
    });

    it('offers nothing without permission', () => {
        for (const status of ['NEW', 'ACKNOWLEDGED', 'CONTACTED', 'CONVERTED', 'BUYER_DISPUTED']) {
            expect(availableEnquiryActions(status, nobody)).toEqual([]);
        }
    });
});

describe('enquiry status presentation', () => {
    it('has a label and a filter option for every status', () => {
        expect(ENQUIRY_STATUS_FILTER_OPTIONS.map(o => o.value)).toEqual([
            'NEW',
            'ACKNOWLEDGED',
            'CONTACTED',
            'CONVERTED',
            'CLOSED',
            'COMPLETION_REPORTED',
            'BUYER_CONFIRMED',
            'BUYER_DISPUTED',
            'REVIEW_ELIGIBLE',
            'UNDER_REVIEW',
            'REVIEW_SUBMITTED',
        ]);
        expect(enquiryStatusLabel('COMPLETION_REPORTED')).toBe('Completion reported');
    });

    it('falls back to the raw value for an unknown status', () => {
        expect(enquiryStatusLabel('SOMETHING_NEW')).toBe('SOMETHING_NEW');
        expect(enquiryStatusVariant('SOMETHING_NEW')).toBe('outline');
    });

    it('marks new and disputed enquiries so they stand out, using variants the Dashboard Badge supports', () => {
        expect(enquiryStatusVariant('NEW')).toBe('warning');
        expect(enquiryStatusVariant('BUYER_DISPUTED')).toBe('destructive');
        const supported = ['default', 'outline', 'destructive', 'success', 'warning'];
        for (const o of ENQUIRY_STATUS_FILTER_OPTIONS) {
            expect(supported).toContain(enquiryStatusVariant(o.value));
        }
    });
});

describe('pageDirectory', () => {
    const sellers: DirectorySeller[] = Array.from({ length: 25 }, (_, i) => ({
        sellerId: String(i + 1),
        sellerName: `Seller ${String.fromCharCode(65 + (i % 26))}${i}`,
    }));

    it('sorts by name and returns one page with the total', () => {
        const first = pageDirectory(sellers, 1, 10);
        expect(first.rows).toHaveLength(10);
        expect(first.totalItems).toBe(25);
        const names = first.rows.map(r => r.sellerName);
        expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
    });

    it('returns the remainder on the last page', () => {
        expect(pageDirectory(sellers, 3, 10).rows).toHaveLength(5);
    });

    it('clamps a page that no longer exists, as after a search narrows the list', () => {
        const res = pageDirectory(sellers.slice(0, 3), 5, 10);
        expect(res.page).toBe(1);
        expect(res.rows).toHaveLength(3);
        expect(pageDirectory([], 4, 10)).toEqual({ rows: [], page: 1, totalItems: 0 });
    });

    it('does not reorder the input', () => {
        const input = [...sellers];
        pageDirectory(input, 1, 10);
        expect(input).toEqual(sellers);
    });

    it('treats a bad page size as 1 rather than dividing by zero', () => {
        expect(pageDirectory(sellers, 1, 0).rows).toHaveLength(1);
    });
});

describe('native page structure', () => {
    it('keeps the list pages on Vendure ListPage inside the Channel binding', () => {
        for (const file of [
            'pages/service-enquiries/ServiceEnquiriesPage.tsx',
            'pages/postpaid-disputes/PostpaidDisputesPage.tsx',
        ]) {
            const src = read(file);
            expect(src).toContain('<ListPage');
            expect(src).toContain('<ActiveChannelBound>');
            expect(src).not.toContain('process.env');
        }
    });

    it('guards every write on the detail pages against a Channel switch', () => {
        for (const file of [
            'pages/service-enquiries/ServiceEnquiryDetailPage.tsx',
            'pages/postpaid-disputes/PostpaidDisputeDetailPage.tsx',
        ]) {
            const src = read(file);
            expect(src).toContain('useChannelWriteGuard');
            expect(src).toContain('STALE_CHANNEL_MESSAGE');
            expect(src).toContain('<ActiveChannelBound>');
        }
    });

    it('requires resolution notes before a dispute decision', () => {
        const src = read('pages/postpaid-disputes/PostpaidDisputeDetailPage.tsx');
        expect(src).toContain('Please enter resolution notes before deciding a dispute.');
    });

    it('registers the detail routes without nav entries and keeps the list nav permissions', () => {
        const src = read('routes.tsx');
        for (const path of [
            '/marketplace/enquiries/$id',
            '/marketplace/postpaid-disputes/$id',
            '/marketplace/pickup-profile/$sellerId',
        ]) {
            expect(src).toContain(`path: '${path}'`);
        }
        expect(src).toContain("requiresPermission: ['ReadSellerEnquiries']");
        expect(src).toContain("requiresPermission: ['ReviewPostpaidCompletionDisputes']");
        expect(src).toContain("requiresPermission: ['ManageSellerPickupProfile', 'ManageSellerVerification']");
        expect((src.match(/navMenuItem:/g) ?? []).length).toBe(6);
    });

    it('keeps the platform Pickup Profile view read-only', () => {
        const src = read('pages/pickup-profile/PlatformPickupProfileView.tsx');
        expect(src).not.toMatch(/api\.mutate|<Input|<Textarea|onSubmit/);
    });
});
