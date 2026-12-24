/**
 * Framework-free helpers for the enquiry and dispute pages: labels, badge tone and which actions a status offers.
 * Kept out of the React files so the rules can be unit tested. The server's state machine remains the authority;
 * these only decide which buttons are shown.
 */

export type EnquiryAction = 'acknowledge' | 'contacted' | 'convert' | 'reportCompletion' | 'close';

export interface EnquiryActionPermissions {
    readonly canManage: boolean;
    readonly canReportCompletion: boolean;
}

export const ENQUIRY_STATUS_LABELS: Readonly<Record<string, string>> = {
    NEW: 'New',
    ACKNOWLEDGED: 'Acknowledged',
    CONTACTED: 'Contacted',
    CONVERTED: 'Converted',
    CLOSED: 'Closed',
    COMPLETION_REPORTED: 'Completion reported',
    BUYER_CONFIRMED: 'Buyer confirmed',
    BUYER_DISPUTED: 'Buyer disputed',
    REVIEW_ELIGIBLE: 'Review eligible',
    UNDER_REVIEW: 'Under review',
    REVIEW_SUBMITTED: 'Review submitted',
};

export type EnquiryBadgeVariant = 'default' | 'outline' | 'destructive' | 'success' | 'warning';

export function enquiryStatusLabel(status: string): string {
    return ENQUIRY_STATUS_LABELS[status] ?? status;
}

export function enquiryStatusVariant(status: string): EnquiryBadgeVariant {
    switch (status) {
        case 'NEW':
            return 'warning';
        case 'BUYER_DISPUTED':
        case 'UNDER_REVIEW':
            return 'destructive';
        case 'BUYER_CONFIRMED':
        case 'REVIEW_ELIGIBLE':
        case 'REVIEW_SUBMITTED':
        case 'CONVERTED':
            return 'success';
        case 'CLOSED':
            return 'default';
        default:
            return 'outline';
    }
}

export const ENQUIRY_STATUS_FILTER_OPTIONS = Object.entries(ENQUIRY_STATUS_LABELS).map(([value, label]) => ({
    value,
    label,
}));

/** The actions the page offers for a status. Mirrors the rules the cards used before the list rework. */
export function availableEnquiryActions(
    status: string,
    perms: EnquiryActionPermissions,
): EnquiryAction[] {
    const actions: EnquiryAction[] = [];
    if (perms.canManage && status === 'NEW') actions.push('acknowledge');
    if (perms.canManage && (status === 'NEW' || status === 'ACKNOWLEDGED')) actions.push('contacted');
    if (perms.canManage && (status === 'ACKNOWLEDGED' || status === 'CONTACTED')) actions.push('convert');
    if (
        perms.canReportCompletion &&
        (status === 'ACKNOWLEDGED' || status === 'CONTACTED' || status === 'CONVERTED')
    ) {
        actions.push('reportCompletion');
    }
    if (perms.canManage && status !== 'CLOSED' && status !== 'REVIEW_SUBMITTED') actions.push('close');
    return actions;
}

export const ENQUIRY_ACTION_LABELS: Readonly<Record<EnquiryAction, string>> = {
    acknowledge: 'Acknowledge',
    contacted: 'Mark contacted',
    convert: 'Mark converted',
    reportCompletion: 'Report completion',
    close: 'Close enquiry',
};
