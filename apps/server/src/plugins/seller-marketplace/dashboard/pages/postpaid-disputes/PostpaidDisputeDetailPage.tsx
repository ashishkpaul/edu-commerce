import {
    Badge,
    Button,
    Page,
    PageActionBar,
    PageActionBarRight,
    PageBlock,
    PageLayout,
    PageTitle,
    Textarea,
    api,
} from '@/vdb/index.js';
import type { AnyRoute } from '@tanstack/react-router';
import React, { useCallback, useEffect, useState } from 'react';

import { ActiveChannelBound, STALE_CHANNEL_MESSAGE, useChannelWriteGuard } from '../../channel-binding.js';
import { disputedEnquiryDetailDocument } from '../../gql/documents.js';
import { RESOLVE_POSTPAID_DISPUTE_MUTATION } from '../../gql/operations.js';
import { enquiryStatusLabel, enquiryStatusVariant } from '../service-enquiries/enquiry-presentation.js';

type DisputeItem = NonNullable<
    Awaited<ReturnType<typeof loadDispute>>['disputedPostpaidEnquiries']['items'][number]
>;

/** The dispute queue holds only open disputes, so the row is read through it with an id filter. */
function loadDispute(id: string) {
    return api.query(disputedEnquiryDetailDocument, {
        options: { filter: { id: { eq: id } }, take: 1 },
    });
}

/**
 * One disputed postpaid completion with the decision a reviewer can take. A decision needs resolution notes. The
 * page stops a decision if the active Channel changed since it loaded (DEC-092), and starts over on a switch.
 */
export function PostpaidDisputeDetailPage({ route }: Readonly<{ route: AnyRoute }>) {
    return (
        <ActiveChannelBound>
            <PostpaidDisputeDetailContent id={(route.useParams() as { id: string }).id} />
        </ActiveChannelBound>
    );
}

function formatDate(value?: string | null): string {
    return value ? new Date(value).toLocaleString() : '—';
}

function PostpaidDisputeDetailContent({ id }: Readonly<{ id: string }>) {
    const channelStillActive = useChannelWriteGuard();
    const [item, setItem] = useState<DisputeItem | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const [notes, setNotes] = useState('');
    const [busy, setBusy] = useState(false);
    const [decided, setDecided] = useState(false);

    const reload = useCallback(async () => {
        setLoading(true);
        try {
            const res = await loadDispute(id);
            setItem(res.disputedPostpaidEnquiries.items[0] ?? null);
            setError(null);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Unable to load this dispute.');
        } finally {
            setLoading(false);
        }
    }, [id]);

    useEffect(() => {
        void reload();
    }, [reload]);

    const decide = async (approveReviewEligibility: boolean) => {
        const trimmed = notes.trim();
        if (!trimmed) {
            setError('Please enter resolution notes before deciding a dispute.');
            return;
        }
        if (!channelStillActive()) {
            setError(STALE_CHANNEL_MESSAGE);
            return;
        }
        setBusy(true);
        setError(null);
        setNotice(null);
        try {
            await api.mutate(RESOLVE_POSTPAID_DISPUTE_MUTATION, {
                enquiryId: id,
                approveReviewEligibility,
                resolutionNotes: trimmed,
            });
            setDecided(true);
            setNotes('');
            setNotice(
                approveReviewEligibility
                    ? 'Dispute resolved: postpaid review eligibility approved.'
                    : 'Dispute resolved: enquiry closed without review eligibility.',
            );
            await reload();
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to resolve the dispute.');
        } finally {
            setBusy(false);
        }
    };

    const open = !!item && !decided;

    return (
        <Page pageId="seller-marketplace-postpaid-dispute-detail">
            <PageTitle>{item ? `Dispute ${item.code}` : 'Dispute'}</PageTitle>
            <PageActionBar>
                <PageActionBarRight>
                    {open && (
                        <>
                            <Button size="sm" disabled={busy} onClick={() => void decide(true)}>
                                Approve review eligibility
                            </Button>
                            <Button size="sm" variant="outline" disabled={busy} onClick={() => void decide(false)}>
                                Close without review eligibility
                            </Button>
                        </>
                    )}
                </PageActionBarRight>
            </PageActionBar>
            <PageLayout>
                <PageBlock column="main" blockId="dispute-feedback" layout="bare">
                    {error && (
                        <div
                            role="alert"
                            className="rounded-md border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive"
                        >
                            {error}
                        </div>
                    )}
                    {notice && (
                        <div className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-700 dark:text-emerald-300">
                            {notice}
                        </div>
                    )}
                    {loading && !item && <p className="text-sm text-muted-foreground">Loading dispute…</p>}
                    {!loading && !item && !error && (
                        <p className="text-sm text-muted-foreground">
                            {decided
                                ? 'This dispute has been decided and is no longer in the review queue.'
                                : 'This dispute was not found in the active channel, or it has already been decided.'}
                        </p>
                    )}
                </PageBlock>
                {item && (
                    <>
                        <PageBlock column="main" blockId="dispute-reason" title="Buyer dispute">
                            <div className="space-y-1 text-sm">
                                <div className="text-xs font-medium text-muted-foreground">
                                    Category: {item.disputeCategory ?? 'N/A'}
                                </div>
                                <p className="whitespace-pre-wrap">{item.disputeReason ?? 'No details provided'}</p>
                            </div>
                        </PageBlock>
                        {item.completionSummary && (
                            <PageBlock column="main" blockId="dispute-completion" title="Seller completion summary">
                                <p className="whitespace-pre-wrap text-sm">{item.completionSummary}</p>
                            </PageBlock>
                        )}
                        <PageBlock
                            column="main"
                            blockId="dispute-resolution"
                            title="Resolution notes"
                            description="Required for either decision. Saved with the decision."
                        >
                            <Textarea
                                rows={4}
                                placeholder="Enter portal operations resolution notes..."
                                value={notes}
                                onChange={e => setNotes(e.currentTarget.value)}
                            />
                        </PageBlock>
                        <PageBlock column="side" blockId="dispute-summary" title="Details">
                            <dl className="space-y-2 text-sm">
                                <div>
                                    <dt className="text-xs font-medium text-muted-foreground">Status</dt>
                                    <dd>
                                        <Badge variant={enquiryStatusVariant(item.status)}>
                                            {enquiryStatusLabel(item.status)}
                                        </Badge>
                                    </dd>
                                </div>
                                <Row label="Buyer" value={item.buyerName} />
                                <Row label="Email" value={item.buyerEmail} />
                                <Row label="Channel" value={`#${item.channelId}`} />
                                <Row label="Disputed" value={formatDate(item.buyerDisputedAt)} />
                                <Row label="Enquiry created" value={formatDate(item.createdAt)} />
                            </dl>
                        </PageBlock>
                    </>
                )}
            </PageLayout>
        </Page>
    );
}

function Row({ label, value }: Readonly<{ label: string; value: string }>) {
    return (
        <div>
            <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
            <dd className="break-words">{value}</dd>
        </div>
    );
}
