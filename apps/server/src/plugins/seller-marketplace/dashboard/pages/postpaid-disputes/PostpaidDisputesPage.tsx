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
} from '@/vdb/index.js';
import React, { useCallback, useEffect, useState } from 'react';
import { ActiveChannelBound } from '../../channel-binding.js';

import {
    DISPUTED_POSTPAID_ENQUIRIES_QUERY,
    RESOLVE_POSTPAID_DISPUTE_MUTATION,
} from '../../gql/operations.js';

interface DisputedEnquiryItem {
    id: string;
    code: string;
    sellerId: string;
    channelId: string;
    buyerName: string;
    buyerEmail: string;
    status: string;
    completionSummary?: string | null;
    disputeCategory?: string | null;
    disputeReason?: string | null;
}

/** Starts over when the Dashboard's active Channel changes, without a browser reload. */
export function PostpaidDisputesPage() {
    return (
        <ActiveChannelBound>
            <PostpaidDisputesPageContent />
        </ActiveChannelBound>
    );
}

function PostpaidDisputesPageContent() {
    const [items, setItems] = useState<DisputedEnquiryItem[]>([]);
    const [loading, setLoading] = useState(true);
    const [errorMessage, setErrorMessage] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const [resolutionNotes, setResolutionNotes] = useState<Record<string, string>>({});

    const loadDisputes = useCallback(async () => {
        setLoading(true);
        setErrorMessage(null);
        try {
            const res = await api.query<{
                disputedPostpaidEnquiries: { items: DisputedEnquiryItem[]; totalItems: number };
            }>(DISPUTED_POSTPAID_ENQUIRIES_QUERY, { skip: 0, take: 50 });
            setItems(res.disputedPostpaidEnquiries?.items ?? []);
        } catch (err) {
            setErrorMessage(err instanceof Error ? err.message : 'Unable to load disputed completions.');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        void loadDisputes();
    }, [loadDisputes]);

    const handleResolve = async (enquiryId: string, approveReviewEligibility: boolean) => {
        const notes = resolutionNotes[enquiryId]?.trim();
        if (!notes) {
            setErrorMessage('Please enter resolution notes before deciding a dispute.');
            return;
        }

        setErrorMessage(null);
        setNotice(null);
        try {
            await api.mutate(RESOLVE_POSTPAID_DISPUTE_MUTATION, {
                enquiryId,
                approveReviewEligibility,
                resolutionNotes: notes,
            });
            setNotice(
                approveReviewEligibility
                    ? 'Dispute resolved: postpaid review eligibility approved.'
                    : 'Dispute resolved: enquiry closed without review eligibility.',
            );
            await loadDisputes();
        } catch (err) {
            setErrorMessage(err instanceof Error ? err.message : 'Failed to resolve dispute.');
        }
    };

    return (
        <Page pageId="seller-marketplace-postpaid-disputes">
            <PageTitle>Postpaid Completion Disputes</PageTitle>
            <PageActionBar>
                <Button variant="outline" onClick={() => void loadDisputes()} disabled={loading}>
                    Refresh
                </Button>
            </PageActionBar>
            <PageLayout>
                <PageBlock column="main" blockId="postpaid-disputes-list" layout="bare">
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
                                    No disputed postpaid completions are currently awaiting review.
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
                                                {item.buyerEmail} • Channel #{item.channelId} • Category:{' '}
                                                {item.disputeCategory ?? 'N/A'}
                                            </CardDescription>
                                        </div>
                                        <Badge variant="destructive">{item.status}</Badge>
                                    </CardHeader>
                                    <CardContent className="space-y-3">
                                        <div className="rounded-md bg-muted/40 p-3 text-sm">
                                            <strong>Buyer dispute reason:</strong>{' '}
                                            {item.disputeReason ?? 'No details provided'}
                                        </div>
                                        {item.completionSummary && (
                                            <div className="rounded-md border p-3 text-xs text-muted-foreground">
                                                <strong>Seller completion summary:</strong> {item.completionSummary}
                                            </div>
                                        )}
                                        <Textarea
                                            rows={2}
                                            placeholder="Enter portal operations resolution notes..."
                                            value={resolutionNotes[item.id] ?? ''}
                                            onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) =>
                                                setResolutionNotes(prev => ({
                                                    ...prev,
                                                    [item.id]: e.currentTarget.value,
                                                }))
                                            }
                                        />
                                        <div className="flex flex-wrap gap-2">
                                            <Button
                                                size="sm"
                                                onClick={() => void handleResolve(item.id, true)}
                                            >
                                                Approve Review Eligibility
                                            </Button>
                                            <Button
                                                size="sm"
                                                variant="outline"
                                                onClick={() => void handleResolve(item.id, false)}
                                            >
                                                Close Without Review Eligibility
                                            </Button>
                                        </div>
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
