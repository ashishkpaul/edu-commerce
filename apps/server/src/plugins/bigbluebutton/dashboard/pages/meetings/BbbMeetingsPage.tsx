import {
    Badge,
    Button,
    Card,
    CardContent,
    Input,
    Page,
    PageActionBar,
    PageBlock,
    PageLayout,
    PageTitle,
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
    api,
} from '@/vdb/index.js';
import React, { useCallback, useEffect, useState } from 'react';

import { ERROR_BOX, dateTime, minutes, stateVariant } from '../../format.js';
import { BBB_MEETINGS_QUERY } from '../../gql/operations.js';
import { useBbbChannelKey } from '../../useBbbChannelKey.js';
import { useBbbViewScope } from '../../useBbbViewScope.js';

interface MeetingRow {
    id: string;
    createdAt: string;
    roomId: string;
    channelId: string;
    serverId?: string | null;
    state: string;
    startedAt?: string | null;
    endedAt?: string | null;
    scheduledEndAt?: string | null;
    attemptCount: number;
    lastError?: string | null;
    reservedSeconds?: number | null;
    usedSeconds?: number | null;
}

const PAGE_SIZE = 25;
const STATE_FILTERS = [
    { value: '', label: 'All states' },
    { value: 'FAILED', label: 'Failed' },
    { value: 'PENDING', label: 'Waiting to start' },
    { value: 'PROVISIONING', label: 'Starting' },
    { value: 'ACTIVE', label: 'Running' },
    { value: 'COMPLETED', label: 'Completed' },
];

/** Starts over when the Dashboard's active Channel changes, without a browser reload. */
export function BbbMeetingsPage() {
    return <BbbMeetingsPageContent key={useBbbChannelKey()} />;
}

function BbbMeetingsPageContent() {
    const { platform } = useBbbViewScope();
    const [rows, setRows] = useState<MeetingRow[]>([]);
    const [totalItems, setTotalItems] = useState(0);
    const [skip, setSkip] = useState(0);
    const [state, setState] = useState('');
    const [channelFilter, setChannelFilter] = useState('');
    const [loading, setLoading] = useState(true);
    const [errorMessage, setErrorMessage] = useState<string | null>(null);

    const load = useCallback(async () => {
        setLoading(true);
        setErrorMessage(null);
        try {
            const res = await api.query<{ bbbMeetings: { items: MeetingRow[]; totalItems: number } }>(BBB_MEETINGS_QUERY, {
                options: {
                    skip,
                    take: PAGE_SIZE,
                    state: state || undefined,
                    channelId: channelFilter.trim() || undefined,
                },
            });
            setRows(res.bbbMeetings?.items ?? []);
            setTotalItems(res.bbbMeetings?.totalItems ?? 0);
        } catch (err) {
            setErrorMessage(err instanceof Error ? err.message : 'Unable to load meetings.');
        } finally {
            setLoading(false);
        }
    }, [skip, state, channelFilter]);

    useEffect(() => {
        void load();
    }, [load]);

    return (
        <Page pageId="bigbluebutton-meetings">
            <PageTitle>{platform === false ? 'Your meetings' : 'Meetings'}</PageTitle>
            <PageActionBar>
                <select
                    aria-label="Filter by meeting state"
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
                {platform === true && (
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
                )}
                <Button variant="outline" onClick={() => void load()} disabled={loading}>
                    Refresh
                </Button>
            </PageActionBar>
            <PageLayout>
                <PageBlock column="full" blockId="bbb-meetings-list" layout="bare">
                    <div className="space-y-4">
                        {errorMessage && <div className={ERROR_BOX}>{errorMessage}</div>}
                        <Card>
                            <CardContent className="pt-6">
                                {!loading && rows.length === 0 ? (
                                    <p className="py-6 text-center text-sm text-muted-foreground">No meetings match this filter.</p>
                                ) : (
                                    <div className="overflow-x-auto">
                                    <Table>
                                        <TableHeader>
                                            <TableRow>
                                                <TableHead>Created</TableHead>
                                                {platform === true && <TableHead>Channel</TableHead>}
                                                <TableHead>State</TableHead>
                                                <TableHead>Reserved</TableHead>
                                                <TableHead>Used</TableHead>
                                                <TableHead>Ends by</TableHead>
                                                {platform === true && <TableHead>Tries</TableHead>}
                                                {platform === true && <TableHead>Problem</TableHead>}
                                            </TableRow>
                                        </TableHeader>
                                        <TableBody>
                                            {rows.map(row => (
                                                <TableRow key={row.id}>
                                                    <TableCell>{dateTime(row.createdAt)}</TableCell>
                                                    {platform === true && <TableCell>{row.channelId}</TableCell>}
                                                    <TableCell>
                                                        <Badge variant={stateVariant(row.state)}>{row.state}</Badge>
                                                    </TableCell>
                                                    <TableCell>{minutes(row.reservedSeconds)}</TableCell>
                                                    <TableCell>{minutes(row.usedSeconds)}</TableCell>
                                                    <TableCell>{dateTime(row.scheduledEndAt)}</TableCell>
                                                    {platform === true && <TableCell>{row.attemptCount}</TableCell>}
                                                    {platform === true && (
                                                        <TableCell className="max-w-[16rem] truncate" title={row.lastError ?? undefined}>
                                                            {row.lastError ?? '-'}
                                                        </TableCell>
                                                    )}
                                                </TableRow>
                                            ))}
                                        </TableBody>
                                    </Table>
                                    </div>
                                )}
                            </CardContent>
                        </Card>
                        {totalItems > PAGE_SIZE && (
                            <div className="flex items-center justify-between text-sm">
                                <Button variant="outline" disabled={skip === 0 || loading} onClick={() => setSkip(Math.max(0, skip - PAGE_SIZE))}>
                                    Previous
                                </Button>
                                <span>
                                    {skip + 1} to {Math.min(skip + PAGE_SIZE, totalItems)} of {totalItems}
                                </span>
                                <Button
                                    variant="outline"
                                    disabled={skip + PAGE_SIZE >= totalItems || loading}
                                    onClick={() => setSkip(skip + PAGE_SIZE)}
                                >
                                    Next
                                </Button>
                            </div>
                        )}
                    </div>
                </PageBlock>
            </PageLayout>
        </Page>
    );
}
