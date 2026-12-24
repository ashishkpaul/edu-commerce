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
    usePermissions,
} from '@/vdb/index.js';
import type { AnyRoute } from '@tanstack/react-router';
import React, { useCallback, useEffect, useState } from 'react';

import { ActiveChannelBound, STALE_CHANNEL_MESSAGE, useChannelWriteGuard } from '../../channel-binding.js';
import { serviceEnquiryDetailDocument } from '../../gql/documents.js';
import {
    ACKNOWLEDGE_ENQUIRY_MUTATION,
    CLOSE_ENQUIRY_MUTATION,
    CONVERT_ENQUIRY_MUTATION,
    MARK_CONTACTED_ENQUIRY_MUTATION,
    REPORT_POSTPAID_COMPLETION_MUTATION,
} from '../../gql/operations.js';
import {
    ENQUIRY_ACTION_LABELS,
    availableEnquiryActions,
    enquiryStatusLabel,
    enquiryStatusVariant,
    type EnquiryAction,
} from './enquiry-presentation.js';

type DetailResult = Awaited<ReturnType<typeof loadDetail>>;

function loadDetail(id: string) {
    return api.query(serviceEnquiryDetailDocument, { id });
}

/**
 * One enquiry: the buyer's message, the status history and the actions the user's permissions allow. Reads and
 * actions go to the active Channel; the page starts over on a Channel switch, and an action stops if the Channel
 * changed since the page loaded (DEC-092).
 */
export function ServiceEnquiryDetailPage({ route }: Readonly<{ route: AnyRoute }>) {
    return (
        <ActiveChannelBound>
            <ServiceEnquiryDetailContent id={(route.useParams() as { id: string }).id} />
        </ActiveChannelBound>
    );
}

function formatDate(value?: string | null): string {
    return value ? new Date(value).toLocaleString() : '—';
}

function ServiceEnquiryDetailContent({ id }: Readonly<{ id: string }>) {
    const { hasPermissions } = usePermissions();
    const perms = {
        canManage: hasPermissions(['ManageSellerEnquiries']),
        canReportCompletion: hasPermissions(['ReportPostpaidCompletion']),
    };
    const channelStillActive = useChannelWriteGuard();
    const [data, setData] = useState<DetailResult | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const [note, setNote] = useState('');
    const [busy, setBusy] = useState(false);

    const reload = useCallback(async () => {
        setLoading(true);
        try {
            setData(await loadDetail(id));
            setError(null);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Unable to load this enquiry.');
        } finally {
            setLoading(false);
        }
    }, [id]);

    useEffect(() => {
        void reload();
    }, [reload]);

    const enquiry = data?.serviceEnquiry ?? null;
    const audits = data?.serviceEnquiryAudits ?? [];

    const run = async (action: EnquiryAction) => {
        if (!channelStillActive()) {
            setError(STALE_CHANNEL_MESSAGE);
            return;
        }
        setBusy(true);
        setError(null);
        setNotice(null);
        const trimmed = note.trim() || undefined;
        try {
            if (action === 'acknowledge') await api.mutate(ACKNOWLEDGE_ENQUIRY_MUTATION, { id, note: trimmed });
            else if (action === 'contacted') await api.mutate(MARK_CONTACTED_ENQUIRY_MUTATION, { id, note: trimmed });
            else if (action === 'convert') await api.mutate(CONVERT_ENQUIRY_MUTATION, { id, note: trimmed });
            else if (action === 'close') await api.mutate(CLOSE_ENQUIRY_MUTATION, { id, note: trimmed });
            else await api.mutate(REPORT_POSTPAID_COMPLETION_MUTATION, { enquiryId: id, completionSummary: trimmed });
            setNote('');
            setNotice('Enquiry status updated.');
            await reload();
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to update the enquiry.');
        } finally {
            setBusy(false);
        }
    };

    const actions = enquiry ? availableEnquiryActions(enquiry.status, perms) : [];

    return (
        <Page pageId="seller-marketplace-enquiry-detail">
            <PageTitle>{enquiry ? `Enquiry ${enquiry.code}` : 'Enquiry'}</PageTitle>
            <PageActionBar>
                <PageActionBarRight>
                    {actions.map(action => (
                        <Button
                            key={action}
                            size="sm"
                            variant={action === 'close' ? 'destructive' : action === 'acknowledge' ? 'default' : 'outline'}
                            disabled={busy}
                            onClick={() => void run(action)}
                        >
                            {ENQUIRY_ACTION_LABELS[action]}
                        </Button>
                    ))}
                </PageActionBarRight>
            </PageActionBar>
            <PageLayout>
                <PageBlock column="main" blockId="enquiry-feedback" layout="bare">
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
                    {loading && !enquiry && <p className="text-sm text-muted-foreground">Loading enquiry…</p>}
                    {!loading && !enquiry && !error && (
                        <p className="text-sm text-muted-foreground">This enquiry was not found in the active channel.</p>
                    )}
                </PageBlock>
                {enquiry && (
                    <>
                        <PageBlock column="main" blockId="enquiry-message" title="Buyer message">
                            <p className="whitespace-pre-wrap text-sm">{enquiry.message}</p>
                        </PageBlock>
                        {(enquiry.completionSummary || enquiry.disputeReason) && (
                            <PageBlock column="main" blockId="enquiry-completion" title="Completion and dispute">
                                <dl className="space-y-3 text-sm">
                                    {enquiry.completionSummary && (
                                        <div>
                                            <dt className="text-xs font-medium text-muted-foreground">Completion summary</dt>
                                            <dd className="whitespace-pre-wrap">{enquiry.completionSummary}</dd>
                                        </div>
                                    )}
                                    {enquiry.disputeReason && (
                                        <div>
                                            <dt className="text-xs font-medium text-muted-foreground">
                                                Buyer dispute{enquiry.disputeCategory ? ` · ${enquiry.disputeCategory}` : ''}
                                            </dt>
                                            <dd className="whitespace-pre-wrap">{enquiry.disputeReason}</dd>
                                        </div>
                                    )}
                                    {enquiry.disputeResolutionNotes && (
                                        <div>
                                            <dt className="text-xs font-medium text-muted-foreground">Resolution notes</dt>
                                            <dd className="whitespace-pre-wrap">{enquiry.disputeResolutionNotes}</dd>
                                        </div>
                                    )}
                                </dl>
                            </PageBlock>
                        )}
                        {actions.length > 0 && (
                            <PageBlock
                                column="main"
                                blockId="enquiry-note"
                                title="Internal note"
                                description="Saved with the next status change. For Report completion, this is the completion summary, and the buyer is asked to confirm it."
                            >
                                <Textarea
                                    rows={3}
                                    placeholder="Internal note or completion summary..."
                                    value={note}
                                    onChange={e => setNote(e.currentTarget.value)}
                                />
                            </PageBlock>
                        )}
                        <PageBlock column="side" blockId="enquiry-status" title="Status">
                            <div className="space-y-3 text-sm">
                                <Badge variant={enquiryStatusVariant(enquiry.status)}>
                                    {enquiryStatusLabel(enquiry.status)}
                                </Badge>
                                <dl className="space-y-2">
                                    <Row label="Received" value={formatDate(enquiry.createdAt)} />
                                    <Row label="Acknowledged" value={formatDate(enquiry.acknowledgedAt)} />
                                    <Row label="Contacted" value={formatDate(enquiry.contactedAt)} />
                                    <Row label="Converted" value={formatDate(enquiry.convertedAt)} />
                                    <Row label="Completion reported" value={formatDate(enquiry.completionReportedAt)} />
                                    <Row label="Closed" value={formatDate(enquiry.closedAt)} />
                                </dl>
                            </div>
                        </PageBlock>
                        <PageBlock column="side" blockId="enquiry-buyer" title="Buyer">
                            <dl className="space-y-2 text-sm">
                                <Row label="Name" value={enquiry.buyerName} />
                                <Row label="Email" value={enquiry.buyerEmail} />
                                <Row label="Phone" value={enquiry.buyerPhone ?? '—'} />
                                <Row
                                    label="Pricing"
                                    value={`${enquiry.pricingDisplayModeSnapshot}${
                                        enquiry.indicativePriceSnapshot ? ` (${enquiry.indicativePriceSnapshot})` : ''
                                    }`}
                                />
                            </dl>
                        </PageBlock>
                        <PageBlock column="side" blockId="enquiry-history" title="History">
                            {audits.length === 0 ? (
                                <p className="text-sm text-muted-foreground">No status changes yet.</p>
                            ) : (
                                <ol className="space-y-3 text-sm">
                                    {audits.map(entry => (
                                        <li key={entry.id}>
                                            <div className="font-medium">
                                                {entry.previousStatus ? `${enquiryStatusLabel(entry.previousStatus)} → ` : ''}
                                                {enquiryStatusLabel(entry.newStatus)}
                                            </div>
                                            <div className="text-xs text-muted-foreground">
                                                {formatDate(entry.createdAt)} · {entry.actorType.toLowerCase()}
                                            </div>
                                            {entry.note && <div className="mt-1 whitespace-pre-wrap">{entry.note}</div>}
                                        </li>
                                    ))}
                                </ol>
                            )}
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
