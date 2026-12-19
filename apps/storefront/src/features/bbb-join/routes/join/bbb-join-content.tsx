'use client';

import {use, useCallback, useEffect, useRef, useState} from 'react';
import {Clock, Loader2, Video, XCircle} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {Card, CardContent, CardDescription, CardHeader, CardTitle} from '@/components/ui/card';
import {Input} from '@/components/ui/input';
import {Label} from '@/components/ui/label';
import {checkInviteAction, joinRoomAction, type InviteState} from '../../actions';
import {DISPLAY_NAME_MAX, DISPLAY_NAME_MIN, cleanDisplayName} from '../../display-name';

/**
 * While the teacher has not started, the page asks again this often, at most this many times. The server allows
 * 20 lookups per link in 5 minutes, so one every 20 seconds leaves room for the join itself.
 */
const POLL_MS = 20_000;
const MAX_POLLS = 30;

type View = InviteState | {kind: 'checking'} | {kind: 'joining'} | {kind: 'opening'} | {kind: 'gave-up'};

export function BbbJoinContent({params}: {params: Promise<{token: string}>}) {
    const {token} = use(params);
    const [view, setView] = useState<View>({kind: 'checking'});
    const [name, setName] = useState('');
    const [nameError, setNameError] = useState<string | null>(null);
    const polls = useRef(0);
    const requested = useRef<string | null>(null);

    const check = useCallback(async () => {
        const state = await checkInviteAction(token).catch(
            (): InviteState => ({kind: 'error', message: 'Something went wrong. Please try again in a moment.'}),
        );
        setView(state);
        return state;
    }, [token]);

    // First lookup. The guard stops React's development replay from asking twice for one link.
    useEffect(() => {
        if (requested.current === token) return;
        requested.current = token;
        polls.current = 0;
        void check();
    }, [token, check]);

    // Wait for the teacher, then look again.
    useEffect(() => {
        if (view.kind !== 'wait') return;
        if (polls.current >= MAX_POLLS) {
            setView({kind: 'gave-up'});
            return;
        }
        const timer = setTimeout(() => {
            polls.current += 1;
            void check();
        }, POLL_MS);
        return () => clearTimeout(timer);
    }, [view, check]);

    async function onJoin(event: React.FormEvent) {
        event.preventDefault();
        const clean = cleanDisplayName(name);
        if (!clean) {
            setNameError(`Enter a name of ${DISPLAY_NAME_MIN} to ${DISPLAY_NAME_MAX} characters.`);
            return;
        }
        setNameError(null);
        setView({kind: 'joining'});
        const result = await joinRoomAction(token, clean).catch(
            (): {kind: 'error'; message: string} => ({kind: 'error', message: 'Something went wrong. Please try again in a moment.'}),
        );
        if (result.kind === 'join') {
            setView({kind: 'opening'});
            window.location.assign(result.url);
            return;
        }
        if (result.kind === 'error') {
            setNameError(result.message);
            setView({kind: 'join'});
            return;
        }
        setView({kind: result.kind});
    }

    if (view.kind === 'checking' || view.kind === 'opening') {
        return (
            <Card>
                <CardHeader>
                    <CardTitle>{view.kind === 'opening' ? 'Opening your session…' : 'Checking your link…'}</CardTitle>
                    <CardDescription>
                        {view.kind === 'opening'
                            ? 'If nothing happens, allow pop-ups for this site and use the link again.'
                            : 'Please wait a moment.'}
                    </CardDescription>
                </CardHeader>
                <CardContent className="flex justify-center py-4">
                    <Loader2 className="h-10 w-10 animate-spin text-primary" />
                </CardContent>
            </Card>
        );
    }

    if (view.kind === 'wait' || view.kind === 'gave-up') {
        return (
            <Card>
                <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                        <Clock className="h-6 w-6 text-muted-foreground" />
                        Waiting for your teacher
                    </CardTitle>
                    <CardDescription>The session has not started yet.</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                    {view.kind === 'wait' ? (
                        <p className="text-sm text-muted-foreground">
                            Keep this page open. It checks again every few seconds and shows the join form as soon as
                            your teacher starts.
                        </p>
                    ) : (
                        <>
                            <p className="text-sm text-muted-foreground">
                                We stopped checking after a while. Ask your teacher to start the session, then check again.
                            </p>
                            <Button
                                onClick={() => {
                                    polls.current = 0;
                                    setView({kind: 'checking'});
                                    void check();
                                }}
                            >
                                Check again
                            </Button>
                        </>
                    )}
                </CardContent>
            </Card>
        );
    }

    if (view.kind === 'join' || view.kind === 'joining') {
        const busy = view.kind === 'joining';
        return (
            <Card>
                <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                        <Video className="h-6 w-6 text-primary" />
                        Join your session
                    </CardTitle>
                    <CardDescription>Your teacher is ready. Enter the name they will see.</CardDescription>
                </CardHeader>
                <CardContent>
                    <form onSubmit={onJoin} className="space-y-4" noValidate>
                        <div className="space-y-2">
                            <Label htmlFor="bbb-display-name">Your name</Label>
                            <Input
                                id="bbb-display-name"
                                value={name}
                                onChange={event => setName(event.target.value)}
                                autoComplete="name"
                                maxLength={DISPLAY_NAME_MAX * 2}
                                disabled={busy}
                                aria-invalid={nameError ? true : undefined}
                                aria-describedby={nameError ? 'bbb-display-name-error' : undefined}
                                autoFocus
                            />
                            {nameError && (
                                <p id="bbb-display-name-error" role="alert" className="text-sm text-destructive">
                                    {nameError}
                                </p>
                            )}
                        </div>
                        <Button type="submit" disabled={busy} className="w-full">
                            {busy ? 'Joining…' : 'Join session'}
                        </Button>
                        <p className="text-xs text-muted-foreground">
                            You will enter the session in your browser. Allow the microphone if you are asked.
                        </p>
                    </form>
                </CardContent>
            </Card>
        );
    }

    if (view.kind === 'error') {
        return (
            <Card>
                <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                        <XCircle className="h-6 w-6 text-destructive" />
                        We could not check your link
                    </CardTitle>
                    <CardDescription>{view.message}</CardDescription>
                </CardHeader>
                <CardContent>
                    <Button
                        onClick={() => {
                            polls.current = 0;
                            setView({kind: 'checking'});
                            void check();
                        }}
                    >
                        Try again
                    </Button>
                </CardContent>
            </Card>
        );
    }

    return (
        <Card>
            <CardHeader>
                <CardTitle className="flex items-center gap-2">
                    <XCircle className="h-6 w-6 text-destructive" />
                    This link does not work
                </CardTitle>
                <CardDescription>It may have expired, been used up, or been replaced by a newer one.</CardDescription>
            </CardHeader>
            <CardContent>
                <p className="text-sm text-muted-foreground">
                    Ask your teacher to send you a new link.
                </p>
            </CardContent>
        </Card>
    );
}
