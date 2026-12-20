import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Input, api } from '@/vdb/index.js';
import React, { useCallback, useEffect, useState } from 'react';

import { ERROR_BOX, NOTICE_BOX, dateTime } from '../../format.js';
import { BBB_ROOM_ACCESS_QUERY, SET_BBB_ROOM_AVAILABILITY_MUTATION } from '../../gql/operations.js';

interface Window {
    availableFrom?: string | null;
    availableUntil?: string | null;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** The value a `datetime-local` input wants: the browser's own local time, to the minute. */
function toInputValue(iso: string | null | undefined): string {
    if (!iso) return '';
    const d = new Date(iso);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** An input value is local time; the server stores UTC, so send an absolute instant. Empty means no limit. */
function toIso(value: string): string | null {
    return value ? new Date(value).toISOString() : null;
}

/**
 * The seller's optional availability window (DEC-089). It only limits when a meeting can start and when a running
 * one ends; the seller still starts every meeting. Times are entered and shown in this browser's time zone.
 */
export function BbbRoomAvailability() {
    const [loaded, setLoaded] = useState<Window | null>(null);
    const [from, setFrom] = useState('');
    const [until, setUntil] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;

    const apply = useCallback((w: Window) => {
        setLoaded(w);
        setFrom(toInputValue(w.availableFrom));
        setUntil(toInputValue(w.availableUntil));
    }, []);

    useEffect(() => {
        void (async () => {
            try {
                const res = await api.query<{ bbbRoomAccess: Window }>(BBB_ROOM_ACCESS_QUERY);
                apply(res.bbbRoomAccess);
            } catch (err) {
                setError(err instanceof Error ? err.message : 'Unable to read the availability window.');
            }
        })();
    }, [apply]);

    const save = async (nextFrom: string, nextUntil: string, done: string) => {
        setBusy(true);
        setError(null);
        setNotice(null);
        try {
            const res = (await api.mutate(SET_BBB_ROOM_AVAILABILITY_MUTATION, {
                input: { availableFrom: toIso(nextFrom), availableUntil: toIso(nextUntil) },
            })) as { setBbbRoomAvailability: Window };
            apply(res.setBbbRoomAvailability);
            setNotice(done);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'The availability window could not be saved.');
        } finally {
            setBusy(false);
        }
    };

    const hasWindow = Boolean(loaded?.availableFrom || loaded?.availableUntil);
    const unchanged = from === toInputValue(loaded?.availableFrom) && until === toInputValue(loaded?.availableUntil);

    return (
        <Card>
            <CardHeader>
                <CardTitle className="text-base">Availability window (optional)</CardTitle>
                <CardDescription>
                    Choose when your room can be used. Before the opening time nobody can start or join, and a meeting you start
                    is ended automatically at the closing time. It never starts a meeting by itself. Leave both empty for no limit.
                </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
                {error && <div className={ERROR_BOX}>{error}</div>}
                {notice && <div className={NOTICE_BOX}>{notice}</div>}
                <div className="grid gap-3 sm:grid-cols-2">
                    <label className="space-y-1 text-sm">
                        <span className="font-medium">Opens at</span>
                        <Input type="datetime-local" value={from} onChange={event => setFrom(event.target.value)} disabled={busy} />
                    </label>
                    <label className="space-y-1 text-sm">
                        <span className="font-medium">Closes at</span>
                        <Input type="datetime-local" value={until} onChange={event => setUntil(event.target.value)} disabled={busy} />
                    </label>
                </div>
                <p className="text-xs text-muted-foreground">
                    Times are in your time zone ({zone}).
                    {hasWindow
                        ? ` Saved: ${loaded?.availableFrom ? `opens ${dateTime(loaded.availableFrom)}` : 'opens any time'}, ${
                              loaded?.availableUntil ? `closes ${dateTime(loaded.availableUntil)}` : 'no closing time'
                          }.`
                        : ' No window is set.'}
                </p>
                <div className="flex flex-wrap gap-2">
                    <Button onClick={() => void save(from, until, 'Availability window saved.')} disabled={busy || unchanged}>
                        Save window
                    </Button>
                    <Button variant="outline" onClick={() => void save('', '', 'Availability window cleared.')} disabled={busy || !hasWindow}>
                        Clear
                    </Button>
                </div>
            </CardContent>
        </Card>
    );
}
