import {
    Badge,
    Button,
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
    Input,
    Page,
    PageActionBar,
    PageBlock,
    PageLayout,
    PageTitle,
    api,
    usePermissions,
} from '@/vdb/index.js';
import React, { useCallback, useEffect, useState } from 'react';

import { ERROR_BOX, NOTICE_BOX, dateTime, minutes, minutesDown, stateVariant } from '../../format.js';
import { useBbbChannelKey } from '../../useBbbChannelKey.js';
import { useBbbViewScope } from '../../useBbbViewScope.js';
import { BbbRoomAvailability } from './BbbRoomAvailability.js';
import { BbbRoomControls } from './BbbRoomControls.js';
import {
    ADJUST_BBB_ALLOWANCE_MUTATION,
    BBB_FREE_ROOMS_QUERY,
    BBB_USAGE_ADJUSTMENTS_QUERY,
} from '../../gql/operations.js';

interface Allowance {
    dayKey: string;
    monthKey: string;
    dailyCapSeconds: number;
    monthlyCapSeconds: number;
    usedTodaySeconds: number;
    usedThisMonthSeconds: number;
    allowedSeconds: number;
}

interface OpenMeeting {
    id: string;
    state: string;
    startedAt?: string | null;
    scheduledEndAt?: string | null;
    reservedSeconds?: number | null;
}

interface FreeRoomRow {
    id: string;
    channelId: string;
    channelCode?: string | null;
    sellerName?: string | null;
    state: string;
    lastError?: string | null;
    failureCount: number;
    openMeeting?: OpenMeeting | null;
    allowance: Allowance;
}

interface AdjustmentRow {
    id: string;
    createdAt: string;
    dayKey: string;
    deltaSeconds: number;
    reason: string;
}

const PAGE_SIZE = 20;
const STATE_FILTERS = [
    { value: '', label: 'All states' },
    { value: 'FAILED', label: 'Failed' },
    { value: 'PROVISIONING', label: 'Starting' },
    { value: 'ACTIVE', label: 'In a meeting' },
    { value: 'IDLE', label: 'Idle' },
];

/** A small bar for "used of cap". A zero cap shows as full: that seller cannot start a meeting. */
function UsageBar({ used, cap, label }: { used: number; cap: number; label: string }) {
    const ratio = cap <= 0 ? 1 : Math.min(1, used / cap);
    return (
        <div className="space-y-1">
            <div className="flex justify-between text-xs text-muted-foreground">
                <span>{label}</span>
                <span>
                    {minutes(used)} of {minutes(cap)}
                </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded bg-muted" role="presentation">
                <div
                    className={ratio >= 1 ? 'h-2 bg-destructive' : 'h-2 bg-primary'}
                    style={{ width: `${Math.round(ratio * 100)}%` }}
                />
            </div>
        </div>
    );
}

/** Starts over when the Dashboard's active Channel changes, without a browser reload. */
export function BbbFreeRoomsPage() {
    return <BbbFreeRoomsPageContent key={useBbbChannelKey()} />;
}

function BbbFreeRoomsPageContent() {
    const { hasPermissions } = usePermissions();
    const { platform } = useBbbViewScope();
    // The server refuses a correction outside the platform view as well; this only hides the button.
    const canAdjust = hasPermissions(['ManageBbbAllowance']) && platform === true;
    // Start, join and invite exist only for a seller's own room; the server refuses them on the platform view too.
    const canUseRoom = hasPermissions(['ManageBbbRoom']) && platform === false;

    const [rows, setRows] = useState<FreeRoomRow[]>([]);
    const [totalItems, setTotalItems] = useState(0);
    const [skip, setSkip] = useState(0);
    const [state, setState] = useState('');
    const [channelFilter, setChannelFilter] = useState('');
    const [loading, setLoading] = useState(true);
    const [errorMessage, setErrorMessage] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);

    const [target, setTarget] = useState<FreeRoomRow | null>(null);
    const [history, setHistory] = useState<AdjustmentRow[]>([]);
    const [deltaMinutes, setDeltaMinutes] = useState('');
    const [dayKey, setDayKey] = useState('');
    const [reason, setReason] = useState('');
    const [saving, setSaving] = useState(false);
    const [dialogError, setDialogError] = useState<string | null>(null);

    const load = useCallback(async () => {
        setLoading(true);
        setErrorMessage(null);
        try {
            const res = await api.query<{ bbbFreeRooms: { items: FreeRoomRow[]; totalItems: number } }>(
                BBB_FREE_ROOMS_QUERY,
                {
                    options: {
                        skip,
                        take: PAGE_SIZE,
                        state: state || undefined,
                        channelId: channelFilter.trim() || undefined,
                    },
                },
            );
            setRows(res.bbbFreeRooms?.items ?? []);
            setTotalItems(res.bbbFreeRooms?.totalItems ?? 0);
        } catch (err) {
            setErrorMessage(err instanceof Error ? err.message : 'Unable to load free rooms.');
        } finally {
            setLoading(false);
        }
    }, [skip, state, channelFilter]);

    useEffect(() => {
        void load();
    }, [load]);

    const openAdjust = async (row: FreeRoomRow) => {
        setTarget(row);
        setDeltaMinutes('');
        setDayKey('');
        setReason('');
        setDialogError(null);
        setHistory([]);
        try {
            const res = await api.query<{ bbbUsageAdjustments: AdjustmentRow[] }>(BBB_USAGE_ADJUSTMENTS_QUERY, {
                channelId: row.channelId,
                take: 10,
            });
            setHistory(res.bbbUsageAdjustments ?? []);
        } catch {
            // The history is a convenience; the correction itself does not depend on it.
        }
    };

    const submitAdjust = async () => {
        if (!target) return;
        const delta = Number(deltaMinutes);
        if (!Number.isInteger(delta) || delta === 0) {
            setDialogError('Enter a whole number of minutes. Use a negative number to give minutes back.');
            return;
        }
        setSaving(true);
        setDialogError(null);
        try {
            await api.mutate(ADJUST_BBB_ALLOWANCE_MUTATION, {
                input: {
                    channelId: target.channelId,
                    deltaMinutes: delta,
                    dayKey: dayKey.trim() || undefined,
                    reason: reason.trim(),
                },
            });
            setNotice(
                delta < 0
                    ? `Gave ${-delta} minute${delta === -1 ? '' : 's'} back to ${target.sellerName ?? target.channelCode}.`
                    : `Counted ${delta} extra minute${delta === 1 ? '' : 's'} against ${target.sellerName ?? target.channelCode}.`,
            );
            setTarget(null);
            await load();
        } catch (err) {
            setDialogError(err instanceof Error ? err.message : 'The correction could not be saved.');
        } finally {
            setSaving(false);
        }
    };

    const lastPage = skip + PAGE_SIZE >= totalItems;

    return (
        <Page pageId="bigbluebutton-free-rooms">
            <PageTitle>{platform === false ? 'Your free room' : 'Free rooms'}</PageTitle>
            <PageActionBar>
                {platform === true && (
                    <>
                        <select
                            aria-label="Filter by room state"
                            className="rounded-md border bg-background px-3 py-2 text-sm"
                            value={state}
                            onChange={event => {
                                setSkip(0);
                                setState(event.target.value);
                            }}
                        >
                            {STATE_FILTERS.map(filter => (
                                <option key={filter.value || 'all'} value={filter.value}>
                                    {filter.label}
                                </option>
                            ))}
                        </select>
                        <Input
                            aria-label="Channel id"
                            className="w-32"
                            placeholder="Channel id"
                            value={channelFilter}
                            onChange={event => {
                                setSkip(0);
                                setChannelFilter(event.target.value);
                            }}
                        />
                    </>
                )}
                <Button variant="outline" onClick={() => void load()} disabled={loading}>
                    Refresh
                </Button>
            </PageActionBar>
            <PageLayout>
                <PageBlock column="main" blockId="bbb-free-rooms-list" layout="bare">
                    <div className="space-y-4">
                        {errorMessage && <div className={ERROR_BOX}>{errorMessage}</div>}
                        {notice && <div className={NOTICE_BOX}>{notice}</div>}
                        {platform === false ? (
                            <p className="text-sm text-muted-foreground">
                                Your free room is a 1:1 room for you and one learner. It has a daily and a monthly allowance (days
                                follow Asia/Kolkata time). If you need more time, contact the marketplace.
                            </p>
                        ) : (
                            <p className="text-sm text-muted-foreground">
                                Each active seller has one 1:1 free room with a daily and a monthly allowance (Asia/Kolkata days). The
                                limits are set under Marketplace, Quota Settings: a seller&apos;s own value, else the Default Channel&apos;s,
                                else 45 minutes a day and 600 a month.
                            </p>
                        )}
                        {canUseRoom && rows.length > 0 && <BbbRoomControls onChanged={() => void load()} />}
                        {canUseRoom && rows.length > 0 && <BbbRoomAvailability />}
                        {!loading && rows.length === 0 && (
                            <Card>
                                <CardContent className="py-8 text-center text-sm text-muted-foreground">
                                    {platform === false
                                        ? 'Your free room is not ready yet. It appears a few minutes after your shop is approved.'
                                        : 'No free rooms match. A room appears a few minutes after a seller is approved.'}
                                </CardContent>
                            </Card>
                        )}
                        {rows.map(row => (
                            <Card key={row.id}>
                                <CardHeader>
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                        <CardTitle className="text-base">
                                            {platform === false ? 'Free room' : (row.sellerName ?? `Channel ${row.channelId}`)}
                                            {platform !== false && row.channelCode && (
                                                <span className="ml-2 text-sm font-normal text-muted-foreground">{row.channelCode}</span>
                                            )}
                                        </CardTitle>
                                        <div className="flex flex-wrap items-center gap-2">
                                            <Badge variant={stateVariant(row.state)}>{row.state}</Badge>
                                            {!row.openMeeting && row.allowance.allowedSeconds < 60 && <Badge variant="warning">No time left</Badge>}
                                        </div>
                                    </div>
                                    <CardDescription>
                                        {platform !== false && `Channel ${row.channelId}`}
                                        {row.openMeeting &&
                                            ` · meeting ${row.openMeeting.state.toLowerCase()}, started ${dateTime(row.openMeeting.startedAt)}`}
                                    </CardDescription>
                                </CardHeader>
                                <CardContent className="space-y-4">
                                    <div className="grid gap-4 sm:grid-cols-2">
                                        <UsageBar
                                            label={`Today (${row.allowance.dayKey})`}
                                            used={row.allowance.usedTodaySeconds}
                                            cap={row.allowance.dailyCapSeconds}
                                        />
                                        <UsageBar
                                            label={`This month (${row.allowance.monthKey})`}
                                            used={row.allowance.usedThisMonthSeconds}
                                            cap={row.allowance.monthlyCapSeconds}
                                        />
                                    </div>
                                    {row.openMeeting ? (
                                        <p className="text-sm text-muted-foreground">
                                            A meeting is open. Its whole allowance is set aside while it runs, and the time you do not use
                                            is given back when it ends.
                                        </p>
                                    ) : (
                                        <p className="text-sm">
                                            A new meeting could run for <span className="font-medium">{minutesDown(row.allowance.allowedSeconds)}</span>.
                                        </p>
                                    )}
                                    {row.state === 'FAILED' && platform === false && (
                                        <div className="rounded-md bg-muted px-3 py-2 text-sm">
                                            The room could not start. Try again in a few minutes; if it keeps happening, contact the
                                            marketplace.
                                        </div>
                                    )}
                                    {row.lastError && (
                                        <div className="rounded-md bg-muted px-3 py-2 text-sm">
                                            <span className="font-medium">Last problem ({row.failureCount} so far): </span>
                                            {row.lastError}
                                        </div>
                                    )}
                                    {canAdjust && (
                                        <Button size="sm" variant="outline" onClick={() => void openAdjust(row)}>
                                            Correct allowance
                                        </Button>
                                    )}
                                </CardContent>
                            </Card>
                        ))}
                        {totalItems > PAGE_SIZE && (
                            <div className="flex items-center justify-between text-sm">
                                <Button variant="outline" disabled={skip === 0 || loading} onClick={() => setSkip(Math.max(0, skip - PAGE_SIZE))}>
                                    Previous
                                </Button>
                                <span>
                                    {skip + 1} to {Math.min(skip + PAGE_SIZE, totalItems)} of {totalItems}
                                </span>
                                <Button variant="outline" disabled={lastPage || loading} onClick={() => setSkip(skip + PAGE_SIZE)}>
                                    Next
                                </Button>
                            </div>
                        )}
                    </div>
                </PageBlock>
            </PageLayout>

            <Dialog open={target !== null} onOpenChange={next => (next ? undefined : setTarget(null))}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>Correct the allowance of {target?.sellerName ?? target?.channelCode}</DialogTitle>
                        <DialogDescription>
                            Enter a negative number to give minutes back, for example after a BBB fault. The original records stay as
                            they are; the correction is saved with your name and the reason.
                        </DialogDescription>
                    </DialogHeader>
                    <div className="space-y-3">
                        {dialogError && <div className={ERROR_BOX}>{dialogError}</div>}
                        <div className="space-y-1">
                            <label className="text-xs font-medium text-muted-foreground" htmlFor="bbb-delta">
                                Minutes (-1440 to 1440, not 0)
                            </label>
                            <Input id="bbb-delta" type="number" value={deltaMinutes} onChange={event => setDeltaMinutes(event.target.value)} />
                        </div>
                        <div className="space-y-1">
                            <label className="text-xs font-medium text-muted-foreground" htmlFor="bbb-day">
                                Day, YYYY-MM-DD (empty means today)
                            </label>
                            <Input id="bbb-day" placeholder={target?.allowance.dayKey} value={dayKey} onChange={event => setDayKey(event.target.value)} />
                        </div>
                        <div className="space-y-1">
                            <label className="text-xs font-medium text-muted-foreground" htmlFor="bbb-reason">
                                Reason (required, up to 500 characters)
                            </label>
                            <Input id="bbb-reason" maxLength={500} value={reason} onChange={event => setReason(event.target.value)} />
                        </div>
                        {history.length > 0 && (
                            <div className="space-y-1 text-xs text-muted-foreground">
                                <p className="font-medium">Recent corrections</p>
                                <ul className="space-y-1">
                                    {history.map(item => (
                                        <li key={item.id}>
                                            {item.dayKey}: {item.deltaSeconds > 0 ? '+' : ''}
                                            {Math.round(item.deltaSeconds / 60)} min, {item.reason}
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        )}
                    </div>
                    <DialogFooter>
                        <Button variant="outline" onClick={() => setTarget(null)} disabled={saving}>
                            Cancel
                        </Button>
                        <Button onClick={() => void submitAdjust()} disabled={saving || reason.trim().length === 0 || deltaMinutes === ''}>
                            Save correction
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </Page>
    );
}
