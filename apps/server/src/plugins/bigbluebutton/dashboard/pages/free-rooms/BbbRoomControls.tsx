import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Input, api } from '@/vdb/index.js';
import React, { useCallback, useEffect, useRef, useState } from 'react';

import { ERROR_BOX, NOTICE_BOX, dateTime } from '../../format.js';
import {
    BBB_ROOM_ACCESS_QUERY,
    CREATE_BBB_INVITE_MUTATION,
    JOIN_BBB_FREE_MEETING_MUTATION,
    START_BBB_FREE_MEETING_MUTATION,
} from '../../gql/operations.js';

interface RoomAccess {
    outcome: 'JOIN' | 'WAIT' | 'START' | 'DENY';
    reason?: string | null;
    message?: string | null;
    meetingState?: string | null;
    allowedMinutes: number;
    availableFrom?: string | null;
    availableUntil?: string | null;
}

interface Invite {
    token: string;
    inviteUrl?: string | null;
    expiresAt: string;
    maxUses: number;
}

const POLL_MS = 3000;
const POLL_LIMIT = 30;

/**
 * Start, join and invite for the seller's own free room (Task 14.4). The server decides what is allowed (one
 * policy for the preview and the actions); this only shows it. The join link is opened straight away and is never
 * kept in the page.
 */
export function BbbRoomControls({ onChanged }: { onChanged: () => void }) {
    const [access, setAccess] = useState<RoomAccess | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const [invite, setInvite] = useState<Invite | null>(null);
    const polls = useRef(0);
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

    const refresh = useCallback(async () => {
        try {
            const res = await api.query<{ bbbRoomAccess: RoomAccess }>(BBB_ROOM_ACCESS_QUERY);
            setAccess(res.bbbRoomAccess);
            return res.bbbRoomAccess;
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Unable to check your room.');
            return null;
        }
    }, []);

    useEffect(() => {
        void refresh();
        return () => {
            if (timer.current) clearTimeout(timer.current);
        };
    }, [refresh]);

    // After a start the meeting is created in the background; keep asking until it is ready or we give up.
    const waitUntilReady = useCallback(() => {
        polls.current = 0;
        const tick = async () => {
            const latest = await refresh();
            polls.current += 1;
            if (latest?.outcome === 'WAIT' && polls.current < POLL_LIMIT) {
                timer.current = setTimeout(() => void tick(), POLL_MS);
            } else {
                onChanged();
                if (latest?.outcome === 'JOIN') setNotice('Your meeting is ready.');
            }
        };
        timer.current = setTimeout(() => void tick(), POLL_MS);
    }, [refresh, onChanged]);

    const start = async () => {
        setBusy(true);
        setError(null);
        setNotice(null);
        try {
            const res = (await api.mutate(START_BBB_FREE_MEETING_MUTATION, {})) as { startBbbFreeMeeting: RoomAccess };
            setAccess(res.startBbbFreeMeeting);
            if (res.startBbbFreeMeeting.outcome === 'WAIT') {
                setNotice('Starting your meeting. This takes a few seconds.');
                waitUntilReady();
            }
            onChanged();
        } catch (err) {
            setError(err instanceof Error ? err.message : 'The meeting could not be started.');
        } finally {
            setBusy(false);
        }
    };

    const join = async () => {
        // Open the tab inside the click, before the request, so the browser does not block it as a pop-up.
        const tab = window.open('about:blank', '_blank');
        if (tab) tab.opener = null;
        setBusy(true);
        setError(null);
        try {
            const res = (await api.mutate(JOIN_BBB_FREE_MEETING_MUTATION, {})) as {
                joinBbbFreeMeeting: { url?: string | null; access: RoomAccess };
            };
            setAccess(res.joinBbbFreeMeeting.access);
            const url = res.joinBbbFreeMeeting.url;
            if (url && tab) {
                tab.location.href = url;
            } else {
                tab?.close();
                setError(res.joinBbbFreeMeeting.access.message ?? 'The meeting is not ready to join yet. Try again in a moment.');
            }
        } catch (err) {
            tab?.close();
            setError(err instanceof Error ? err.message : 'Unable to join the meeting.');
        } finally {
            setBusy(false);
        }
    };

    const createInvite = async () => {
        setBusy(true);
        setError(null);
        try {
            const res = (await api.mutate(CREATE_BBB_INVITE_MUTATION, {})) as { createBbbInvite: Invite };
            setInvite(res.createBbbInvite);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'The invite could not be created.');
        } finally {
            setBusy(false);
        }
    };

    const copy = async (text: string) => {
        try {
            await navigator.clipboard.writeText(text);
            setNotice('Copied.');
        } catch {
            setNotice('Select the text and copy it.');
        }
    };

    const outcome = access?.outcome;
    const shown = invite?.inviteUrl ?? invite?.token ?? '';

    return (
        <Card>
            <CardHeader>
                <CardTitle className="text-base">Meeting</CardTitle>
                <CardDescription>
                    {outcome === 'JOIN' && 'Your meeting is running.'}
                    {outcome === 'WAIT' && 'Your meeting is starting.'}
                    {outcome === 'START' && `Ready to start. A new meeting can run for up to ${access?.allowedMinutes} minutes.`}
                    {outcome === 'DENY' && (access?.message ?? 'Meetings are not available right now.')}
                    {!access && 'Checking your room...'}
                </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
                {error && <div className={ERROR_BOX}>{error}</div>}
                {notice && <div className={NOTICE_BOX}>{notice}</div>}
                <div className="flex flex-wrap gap-2">
                    <Button onClick={() => void start()} disabled={busy || outcome !== 'START'}>
                        Start meeting
                    </Button>
                    <Button variant="secondary" onClick={() => void join()} disabled={busy || outcome !== 'JOIN'}>
                        Join meeting
                    </Button>
                    <Button variant="outline" onClick={() => void createInvite()} disabled={busy || access === null || access.reason === 'SELLER_NOT_ACTIVE'}>
                        Create invite link
                    </Button>
                </div>
                {invite && (
                    <div className="space-y-2 rounded-md bg-muted px-3 py-3 text-sm">
                        <p className="font-medium">Send this to the one person you are inviting</p>
                        <div className="flex gap-2">
                            <Input readOnly aria-label="Invite link" value={shown} onFocus={event => event.currentTarget.select()} />
                            <Button size="sm" variant="outline" onClick={() => void copy(shown)}>
                                Copy
                            </Button>
                        </div>
                        <p className="text-xs text-muted-foreground">
                            It works until {dateTime(invite.expiresAt)} and opens up to {invite.maxUses} times. It is shown only now; creating
                            a new one cancels this one.
                            {!invite.inviteUrl && ' This site has no join page configured yet, so only the code is shown.'}
                        </p>
                    </div>
                )}
            </CardContent>
        </Card>
    );
}
