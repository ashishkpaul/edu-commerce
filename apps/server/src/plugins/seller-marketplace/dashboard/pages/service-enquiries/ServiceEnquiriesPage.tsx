import {
    Badge,
    Button,
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
    Page,
    PageActionBar,
    PageBlock,
    PageLayout,
    PageTitle,
    Textarea,
    api,
    usePermissions,
} from '@/vdb/index.js';
import React, { useCallback, useEffect, useState } from 'react';
import { ActiveChannelBound } from '../../channel-binding.js';

import {
    ACKNOWLEDGE_ENQUIRY_MUTATION,
    CLOSE_ENQUIRY_MUTATION,
    CONVERT_ENQUIRY_MUTATION,
    MARK_CONTACTED_ENQUIRY_MUTATION,
    REPORT_POSTPAID_COMPLETION_MUTATION,
    SERVICE_ENQUIRIES_QUERY,
} from '../../gql/operations.js';

interface ServiceEnquiryItem {
    id: string;
    code: string;
    createdAt: string;
    productId: string;
    buyerName: string;
    buyerEmail: string;
    buyerPhone?: string | null;
    message: string;
    pricingDisplayModeSnapshot: string;
    indicativePriceSnapshot?: string | null;
    status: string;
    completionSummary?: string | null;
}

/** Starts over when the Dashboard's active Channel changes, without a browser reload. */
export function ServiceEnquiriesPage() {
    return (
        <ActiveChannelBound>
            <ServiceEnquiriesPageContent />
        </ActiveChannelBound>
    );
}

function ServiceEnquiriesPageContent() {
    const { hasPermissions } = usePermissions();
    const canManage = hasPermissions(['ManageSellerEnquiries']);
    const canReportCompletion = hasPermissions(['ReportPostpaidCompletion']);

    const [items, setItems] = useState<ServiceEnquiryItem[]>([]);
    const [loading, setLoading] = useState(true);
    const [errorMessage, setErrorMessage] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const [notes, setNotes] = useState<Record<string, string>>({});

    const loadEnquiries = useCallback(async () => {
        setLoading(true);
        setErrorMessage(null);
        try {
            const res = await api.query<{
                serviceEnquiries: { items: ServiceEnquiryItem[]; totalItems: number };
            }>(SERVICE_ENQUIRIES_QUERY, { skip: 0, take: 50 });
            setItems(res.serviceEnquiries?.items ?? []);
        } catch (err) {
            setErrorMessage(err instanceof Error ? err.message : 'Unable to load service enquiries.');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        void loadEnquiries();
    }, [loadEnquiries]);

    const runAction = async (
        id: string,
        action: 'acknowledge' | 'contacted' | 'convert' | 'close' | 'reportCompletion',
    ) => {
        setErrorMessage(null);
        setNotice(null);
        const note = notes[id]?.trim() || undefined;
        try {
            if (action === 'acknowledge') {
                await api.mutate(ACKNOWLEDGE_ENQUIRY_MUTATION, { id, note });
            } else if (action === 'contacted') {
                await api.mutate(MARK_CONTACTED_ENQUIRY_MUTATION, { id, note });
            } else if (action === 'convert') {
                await api.mutate(CONVERT_ENQUIRY_MUTATION, { id, note });
            } else if (action === 'close') {
                await api.mutate(CLOSE_ENQUIRY_MUTATION, { id, note });
            } else {
                await api.mutate(REPORT_POSTPAID_COMPLETION_MUTATION, {
                    enquiryId: id,
                    completionSummary: note,
                });
            }
            setNotice('Enquiry status updated.');
            await loadEnquiries();
        } catch (err) {
            setErrorMessage(err instanceof Error ? err.message : 'Failed to update enquiry.');
        }
    };

    return (
        <Page pageId="seller-marketplace-enquiries">
            <PageTitle>Service Enquiries</PageTitle>
            <PageActionBar>
                <Button variant="outline" onClick={() => void loadEnquiries()} disabled={loading}>
                    Refresh
                </Button>
            </PageActionBar>
            <PageLayout>
                <PageBlock column="main" blockId="service-enquiries-list" layout="bare">
                    <div className="space-y-4">
                        {errorMessage && (
                            <div className="rounded-md border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
                                {errorMessage}
                            </div>
                        )}
                        {notice && (
                            <div className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-700 dark:text-emerald-300">
                                {notice}
                            </div>
                        )}

                        {items.length === 0 && !loading ? (
                            <Card>
                                <CardContent className="py-8 text-sm text-muted-foreground">
                                    No postpaid service enquiries found for the active Channel.
                                </CardContent>
                            </Card>
                        ) : (
                            items.map(item => (
                                <Card key={item.id}>
                                    <CardHeader className="flex flex-row items-start justify-between gap-4">
                                        <div>
                                            <CardTitle className="text-base">
                                                {item.code} — {item.buyerName}
                                            </CardTitle>
                                            <CardDescription>
                                                {item.buyerEmail}
                                                {item.buyerPhone ? ` • ${item.buyerPhone}` : ''} •{' '}
                                                {item.pricingDisplayModeSnapshot}
                                                {item.indicativePriceSnapshot
                                                    ? ` (${item.indicativePriceSnapshot})`
                                                    : ''}
                                            </CardDescription>
                                        </div>
                                        <Badge variant="outline">{item.status}</Badge>
                                    </CardHeader>
                                    <CardContent className="space-y-3">
                                        <p className="rounded-md bg-muted/40 p-3 text-sm">{item.message}</p>
                                        {(canManage || canReportCompletion) && (
                                            <div className="space-y-2">
                                                <Textarea
                                                    rows={2}
                                                    placeholder="Internal note or completion summary..."
                                                    value={notes[item.id] ?? ''}
                                                    onChange={e =>
                                                        setNotes(prev => ({
                                                            ...prev,
                                                            [item.id]: e.target.value,
                                                        }))
                                                    }
                                                />
                                                <div className="flex flex-wrap gap-2">
                                                    {canManage && item.status === 'NEW' && (
                                                        <Button
                                                            size="sm"
                                                            onClick={() => void runAction(item.id, 'acknowledge')}
                                                        >
                                                            Acknowledge
                                                        </Button>
                                                    )}
                                                    {canManage &&
                                                        (item.status === 'NEW' || item.status === 'ACKNOWLEDGED') && (
                                                            <Button
                                                                size="sm"
                                                                variant="outline"
                                                                onClick={() => void runAction(item.id, 'contacted')}
                                                            >
                                                                Mark Contacted
                                                            </Button>
                                                        )}
                                                    {canManage &&
                                                        (item.status === 'ACKNOWLEDGED' || item.status === 'CONTACTED') && (
                                                            <Button
                                                                size="sm"
                                                                variant="outline"
                                                                onClick={() => void runAction(item.id, 'convert')}
                                                            >
                                                                Mark Converted
                                                            </Button>
                                                        )}
                                                    {canReportCompletion &&
                                                        (item.status === 'ACKNOWLEDGED' ||
                                                            item.status === 'CONTACTED' ||
                                                            item.status === 'CONVERTED') && (
                                                            <Button
                                                                size="sm"
                                                                onClick={() =>
                                                                    void runAction(item.id, 'reportCompletion')
                                                                }
                                                            >
                                                                Report Completion & Request Buyer Confirmation
                                                            </Button>
                                                        )}
                                                    {canManage &&
                                                        item.status !== 'CLOSED' &&
                                                        item.status !== 'REVIEW_SUBMITTED' && (
                                                            <Button
                                                                size="sm"
                                                                variant="destructive"
                                                                onClick={() => void runAction(item.id, 'close')}
                                                            >
                                                                Close
                                                            </Button>
                                                        )}
                                                </div>
                                            </div>
                                        )}
                                    </CardContent>
                                </Card>
                            ))
                        )}
                    </div>
                </PageBlock>
            </PageLayout>
        </Page>
    );
}
