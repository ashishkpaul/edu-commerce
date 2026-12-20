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
    APPROVE_PRODUCT_REVIEW_MUTATION,
    PRODUCT_REVIEWS_QUERY,
    REJECT_PRODUCT_REVIEW_MUTATION,
    SET_PRODUCT_REVIEW_REPLY_MUTATION,
} from '../../gql/operations.js';

type ReviewState = 'PENDING' | 'APPROVED' | 'REJECTED' | 'REPORTED';

interface ReviewItem {
    id: string;
    createdAt: string;
    productId: string;
    product?: { name: string } | null;
    rating: number;
    title?: string | null;
    body?: string | null;
    authorName: string;
    state: ReviewState;
    verificationLabel: string;
    openReportCount: number;
    platformDecisionLocked: boolean;
    reply?: { body: string; repliedAt: string } | null;
}

const PAGE_SIZE = 20;
const STATE_FILTERS: { value: ReviewState | ''; label: string }[] = [
    { value: 'PENDING', label: 'Waiting for a decision' },
    { value: 'REPORTED', label: 'Reported by buyers' },
    { value: 'APPROVED', label: 'Approved' },
    { value: 'REJECTED', label: 'Rejected' },
    { value: '', label: 'All' },
];

const stars = (rating: number) => '★'.repeat(rating) + '☆'.repeat(Math.max(0, 5 - rating));

function stateVariant(state: ReviewState): 'success' | 'warning' | 'destructive' {
    if (state === 'APPROVED') return 'success';
    if (state === 'REJECTED' || state === 'REPORTED') return 'destructive';
    return 'warning';
}

/** Starts over when the Dashboard's active Channel changes, without a browser reload. */
export function ReviewsPage() {
    return (
        <ActiveChannelBound>
            <ReviewsPageContent />
        </ActiveChannelBound>
    );
}

function ReviewsPageContent() {
    const [items, setItems] = useState<ReviewItem[]>([]);
    const [totalItems, setTotalItems] = useState(0);
    const [skip, setSkip] = useState(0);
    const [state, setState] = useState<ReviewState | ''>('PENDING');
    const [loading, setLoading] = useState(true);
    const [errorMessage, setErrorMessage] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const [rejectReasons, setRejectReasons] = useState<Record<string, string>>({});
    const [replies, setReplies] = useState<Record<string, string>>({});

    const load = useCallback(async () => {
        setLoading(true);
        setErrorMessage(null);
        try {
            const res = await api.query<{ productReviews: { items: ReviewItem[]; totalItems: number } }>(
                PRODUCT_REVIEWS_QUERY,
                { skip, take: PAGE_SIZE, state: state || undefined, sortBy: 'NEWEST' },
            );
            setItems(res.productReviews?.items ?? []);
            setTotalItems(res.productReviews?.totalItems ?? 0);
        } catch (err) {
            setErrorMessage(err instanceof Error ? err.message : 'Unable to load reviews.');
        } finally {
            setLoading(false);
        }
    }, [skip, state]);

    useEffect(() => {
        void load();
    }, [load]);

    const run = async (action: () => Promise<unknown>, success: string) => {
        setErrorMessage(null);
        setNotice(null);
        try {
            await action();
            setNotice(success);
            await load();
        } catch (err) {
            setErrorMessage(err instanceof Error ? err.message : 'The action failed.');
        }
    };

    const approve = (id: string) =>
        run(() => api.mutate(APPROVE_PRODUCT_REVIEW_MUTATION, { id }), 'Review approved. It is now public.');

    const reject = (id: string) => {
        const note = rejectReasons[id]?.trim();
        if (!note) {
            setErrorMessage('Enter a reason before rejecting a review. It is internal and the buyer does not see it.');
            return Promise.resolve();
        }
        return run(() => api.mutate(REJECT_PRODUCT_REVIEW_MUTATION, { id, note }), 'Review rejected.');
    };

    const saveReply = (id: string, body: string | null) =>
        run(
            () => api.mutate(SET_PRODUCT_REVIEW_REPLY_MUTATION, { id, body }),
            body ? 'Reply published.' : 'Reply removed.',
        );

    return (
        <Page pageId="buyer-engagement-reviews">
            <PageTitle>Product Reviews</PageTitle>
            <PageActionBar>
                <select
                    aria-label="Filter by state"
                    className="rounded-md border bg-background px-3 py-2 text-sm"
                    value={state}
                    onChange={event => {
                        setSkip(0);
                        setState(event.target.value as ReviewState | '');
                    }}
                >
                    {STATE_FILTERS.map(filter => (
                        <option key={filter.value || 'all'} value={filter.value}>
                            {filter.label}
                        </option>
                    ))}
                </select>
                <Button variant="outline" onClick={() => void load()} disabled={loading}>
                    Refresh
                </Button>
            </PageActionBar>
            <PageLayout>
                <PageBlock column="main" blockId="reviews-list" layout="bare">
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
                        {!loading && items.length === 0 && (
                            <Card>
                                <CardContent className="py-8 text-center text-sm text-muted-foreground">
                                    No reviews match this filter.
                                </CardContent>
                            </Card>
                        )}

                        {items.map(review => (
                            <Card key={review.id}>
                                <CardHeader>
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                        <CardTitle className="text-base">
                                            {review.product?.name ?? `Product ${review.productId}`}
                                        </CardTitle>
                                        <div className="flex flex-wrap gap-2">
                                            <Badge variant={stateVariant(review.state)}>{review.state}</Badge>
                                            {review.openReportCount > 0 && (
                                                <Badge variant="destructive">
                                                    {review.openReportCount} report{review.openReportCount === 1 ? '' : 's'}
                                                </Badge>
                                            )}
                                            {review.platformDecisionLocked && (
                                                <Badge variant="outline">Decided by the marketplace</Badge>
                                            )}
                                        </div>
                                    </div>
                                    <CardDescription>
                                        {stars(review.rating)} · {review.authorName} ·{' '}
                                        {new Date(review.createdAt).toLocaleDateString()} · {review.verificationLabel}
                                    </CardDescription>
                                </CardHeader>
                                <CardContent className="space-y-4">
                                    {review.title && <p className="font-medium">{review.title}</p>}
                                    {/* Review text is user input: it is rendered as text, never as HTML. */}
                                    {review.body && <p className="whitespace-pre-wrap text-sm">{review.body}</p>}

                                    {review.reply && (
                                        <div className="rounded-md bg-muted px-3 py-2 text-sm">
                                            <span className="font-medium">Your reply: </span>
                                            <span className="whitespace-pre-wrap">{review.reply.body}</span>
                                        </div>
                                    )}

                                    {review.state === 'APPROVED' && (
                                        <div className="space-y-2">
                                            <Textarea
                                                placeholder="Public reply (one per review)"
                                                value={replies[review.id] ?? review.reply?.body ?? ''}
                                                onChange={event =>
                                                    setReplies(current => ({ ...current, [review.id]: event.target.value }))
                                                }
                                            />
                                            <div className="flex gap-2">
                                                <Button
                                                    size="sm"
                                                    onClick={() => void saveReply(review.id, replies[review.id] ?? '')}
                                                    disabled={!(replies[review.id] ?? '').trim()}
                                                >
                                                    {review.reply ? 'Update reply' : 'Publish reply'}
                                                </Button>
                                                {review.reply && (
                                                    <Button
                                                        size="sm"
                                                        variant="outline"
                                                        onClick={() => void saveReply(review.id, null)}
                                                    >
                                                        Remove reply
                                                    </Button>
                                                )}
                                            </div>
                                        </div>
                                    )}

                                    <div className="space-y-2">
                                        {review.state !== 'REJECTED' && (
                                            <Textarea
                                                placeholder="Reason for rejecting (required, internal)"
                                                value={rejectReasons[review.id] ?? ''}
                                                onChange={event =>
                                                    setRejectReasons(current => ({
                                                        ...current,
                                                        [review.id]: event.target.value,
                                                    }))
                                                }
                                            />
                                        )}
                                        <div className="flex flex-wrap gap-2">
                                            {review.state !== 'APPROVED' && (
                                                <Button size="sm" onClick={() => void approve(review.id)}>
                                                    {review.state === 'REPORTED' ? 'Dismiss reports and approve' : 'Approve'}
                                                </Button>
                                            )}
                                            {review.state !== 'REJECTED' && (
                                                <Button
                                                    size="sm"
                                                    variant="destructive"
                                                    onClick={() => void reject(review.id)}
                                                >
                                                    Reject
                                                </Button>
                                            )}
                                        </div>
                                    </div>
                                </CardContent>
                            </Card>
                        ))}

                        <div className="flex items-center justify-between text-sm text-muted-foreground">
                            <span>
                                {totalItems === 0 ? 0 : skip + 1}–{Math.min(skip + PAGE_SIZE, totalItems)} of {totalItems}
                            </span>
                            <div className="flex gap-2">
                                <Button
                                    variant="outline"
                                    size="sm"
                                    disabled={skip === 0 || loading}
                                    onClick={() => setSkip(Math.max(0, skip - PAGE_SIZE))}
                                >
                                    Previous
                                </Button>
                                <Button
                                    variant="outline"
                                    size="sm"
                                    disabled={skip + PAGE_SIZE >= totalItems || loading}
                                    onClick={() => setSkip(skip + PAGE_SIZE)}
                                >
                                    Next
                                </Button>
                            </div>
                        </div>
                    </div>
                </PageBlock>
            </PageLayout>
        </Page>
    );
}
