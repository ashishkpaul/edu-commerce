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
    Switch,
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
    api,
    usePermissions,
} from '@/vdb/index.js';
import React, { useCallback, useEffect, useState } from 'react';

import { ERROR_BOX, NOTICE_BOX, dateTime } from '../../format.js';
import { useBbbChannelKey } from '../../useBbbChannelKey.js';
import { useBbbViewScope } from '../../useBbbViewScope.js';
import {
    BBB_SERVERS_QUERY,
    CREATE_BBB_SERVER_MUTATION,
    SET_BBB_SERVER_SECRET_MUTATION,
    UPDATE_BBB_SERVER_MUTATION,
} from '../../gql/operations.js';

interface BbbServerRow {
    id: string;
    name: string;
    apiUrl: string;
    checksumAlgorithm: string;
    enabled: boolean;
    hasSecret: boolean;
    updatedAt: string;
}

type Editor =
    | { kind: 'create' }
    | { kind: 'edit'; server: BbbServerRow }
    | { kind: 'secret'; server: BbbServerRow }
    | null;

const ALGORITHMS = ['sha256', 'sha1', 'sha512'];
const MIN_SECRET_LENGTH = 16;

/** Starts over when the Dashboard's active Channel changes, without a browser reload. */
export function BbbServersPage() {
    return <BbbServersPageContent key={useBbbChannelKey()} />;
}

/** Server settings are platform operations (DEC-080). A seller who types the URL gets a plain notice, not API errors. */
function BbbServersPageContent() {
    const { hasPermissions } = usePermissions();
    const { platform } = useBbbViewScope();
    // Servers are platform-wide. A Super Admin working inside a seller Channel holds the permission but the API
    // refuses the list there, so the page waits for the scope and asks them to switch Channel instead of failing.
    if (hasPermissions(['ReadBbbServers']) && platform === undefined) {
        return (
            <Page pageId="bigbluebutton-servers">
                <PageTitle>BigBlueButton servers</PageTitle>
            </Page>
        );
    }
    if (hasPermissions(['ReadBbbServers']) && platform === false) {
        return (
            <Page pageId="bigbluebutton-servers">
                <PageTitle>BigBlueButton servers</PageTitle>
                <PageLayout>
                    <PageBlock column="full" blockId="bbb-servers-wrong-channel" layout="bare">
                        <p className="text-sm text-muted-foreground">
                            Servers are set up for the whole marketplace. Switch to the Default channel to see and change them.
                        </p>
                    </PageBlock>
                </PageLayout>
            </Page>
        );
    }
    if (!hasPermissions(['ReadBbbServers'])) {
        return (
            <Page pageId="bigbluebutton-servers">
                <PageTitle>BigBlueButton servers</PageTitle>
                <PageLayout>
                    <PageBlock column="full" blockId="bbb-servers-unavailable" layout="bare">
                        <p className="text-sm text-muted-foreground">
                            Server settings are managed by the marketplace. Your free room and meetings are under
                            BigBlueButton in the menu.
                        </p>
                    </PageBlock>
                </PageLayout>
            </Page>
        );
    }
    return <BbbServersContent />;
}

function BbbServersContent() {
    const { hasPermissions } = usePermissions();
    const canManage = hasPermissions(['ManageBbbServers']);

    const [servers, setServers] = useState<BbbServerRow[]>([]);
    const [loading, setLoading] = useState(true);
    const [errorMessage, setErrorMessage] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const [editor, setEditor] = useState<Editor>(null);

    const [name, setName] = useState('');
    const [apiUrl, setApiUrl] = useState('');
    const [algorithm, setAlgorithm] = useState('sha256');
    const [enabled, setEnabled] = useState(true);
    // The shared secret lives only in this field while a dialog is open. It is cleared on close and never shown again.
    const [secret, setSecret] = useState('');
    const [saving, setSaving] = useState(false);
    const [dialogError, setDialogError] = useState<string | null>(null);

    const load = useCallback(async () => {
        setLoading(true);
        setErrorMessage(null);
        try {
            const res = await api.query<{ bbbServers: BbbServerRow[] }>(BBB_SERVERS_QUERY);
            setServers(res.bbbServers ?? []);
        } catch (err) {
            setErrorMessage(err instanceof Error ? err.message : 'Unable to load BigBlueButton servers.');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        void load();
    }, [load]);

    const open = (next: Editor) => {
        setDialogError(null);
        setSecret('');
        if (next?.kind === 'edit') {
            setName(next.server.name);
            setApiUrl(next.server.apiUrl);
            setAlgorithm(next.server.checksumAlgorithm);
            setEnabled(next.server.enabled);
        } else if (next?.kind === 'create') {
            setName('');
            setApiUrl('');
            setAlgorithm('sha256');
            setEnabled(true);
        }
        setEditor(next);
    };

    const close = () => {
        setSecret('');
        setEditor(null);
    };

    const submit = async () => {
        if (!editor) return;
        setSaving(true);
        setDialogError(null);
        try {
            if (editor.kind === 'create') {
                await api.mutate(CREATE_BBB_SERVER_MUTATION, {
                    input: { name: name.trim(), apiUrl: apiUrl.trim(), secret, checksumAlgorithm: algorithm, enabled },
                });
                setNotice('Server added.');
            } else if (editor.kind === 'edit') {
                await api.mutate(UPDATE_BBB_SERVER_MUTATION, {
                    input: {
                        id: editor.server.id,
                        name: name.trim(),
                        apiUrl: apiUrl.trim(),
                        checksumAlgorithm: algorithm,
                        enabled,
                    },
                });
                setNotice('Server saved.');
            } else {
                await api.mutate(SET_BBB_SERVER_SECRET_MUTATION, { id: editor.server.id, secret });
                setNotice('Shared secret replaced.');
            }
            close();
            await load();
        } catch (err) {
            setDialogError(err instanceof Error ? err.message : 'The change could not be saved.');
        } finally {
            setSaving(false);
        }
    };

    const toggle = async (server: BbbServerRow, next: boolean) => {
        setErrorMessage(null);
        setNotice(null);
        try {
            await api.mutate(UPDATE_BBB_SERVER_MUTATION, { input: { id: server.id, enabled: next } });
            setNotice(next ? `${server.name} is enabled.` : `${server.name} is disabled.`);
            await load();
        } catch (err) {
            setErrorMessage(err instanceof Error ? err.message : 'The change could not be saved.');
        }
    };

    const enabledServers = servers.filter(server => server.enabled && server.hasSecret);
    const secretTooShort = (editor?.kind === 'create' || editor?.kind === 'secret') && secret.length < MIN_SECRET_LENGTH;
    const canSubmit =
        !saving &&
        !secretTooShort &&
        (editor?.kind === 'secret' || (name.trim().length > 0 && apiUrl.trim().length > 0));

    return (
        <Page pageId="bigbluebutton-servers">
            <PageTitle>BigBlueButton servers</PageTitle>
            <PageActionBar>
                <Button variant="outline" onClick={() => void load()} disabled={loading}>
                    Refresh
                </Button>
                {canManage && <Button onClick={() => open({ kind: 'create' })}>Add server</Button>}
            </PageActionBar>
            <PageLayout>
                <PageBlock column="full" blockId="bbb-servers-list" layout="bare">
                    <div className="space-y-4">
                        {errorMessage && <div className={ERROR_BOX}>{errorMessage}</div>}
                        {notice && <div className={NOTICE_BOX}>{notice}</div>}
                        {!loading && !errorMessage && enabledServers.length === 0 && (
                            <div className={ERROR_BOX}>
                                No enabled server has a shared secret. Every free-room request is refused until one is added.
                            </div>
                        )}
                        {enabledServers.length > 1 && (
                            <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm">
                                Release 1.0 uses one server: the enabled one with the lowest id ({enabledServers[0].name}).
                                The others stay idle until server pools arrive.
                            </div>
                        )}
                        <Card>
                            <CardHeader>
                                <CardTitle>Servers</CardTitle>
                                <CardDescription>
                                    The shared secret signs every call to BigBlueButton. It can be set and replaced here, and it is
                                    never shown again. A meeting stays on the server it started on.
                                </CardDescription>
                            </CardHeader>
                            <CardContent>
                                {servers.length === 0 && !loading && !errorMessage ? (
                                    <p className="py-6 text-center text-sm text-muted-foreground">No servers yet.</p>
                                ) : (
                                    <div className="overflow-x-auto">
                                    <Table>
                                        <TableHeader>
                                            <TableRow>
                                                <TableHead>Name</TableHead>
                                                <TableHead>API URL</TableHead>
                                                <TableHead>Checksum</TableHead>
                                                <TableHead>Secret</TableHead>
                                                <TableHead>Enabled</TableHead>
                                                <TableHead>Updated</TableHead>
                                                {canManage && <TableHead className="text-right">Actions</TableHead>}
                                            </TableRow>
                                        </TableHeader>
                                        <TableBody>
                                            {servers.map(server => (
                                                <TableRow key={server.id}>
                                                    <TableCell className="font-medium">{server.name}</TableCell>
                                                    <TableCell className="max-w-[18rem] truncate">{server.apiUrl}</TableCell>
                                                    <TableCell>{server.checksumAlgorithm}</TableCell>
                                                    <TableCell>
                                                        <Badge variant={server.hasSecret ? 'success' : 'destructive'}>
                                                            {server.hasSecret ? 'Set' : 'Missing'}
                                                        </Badge>
                                                    </TableCell>
                                                    <TableCell>
                                                        {canManage ? (
                                                            <Switch
                                                                aria-label={`Enable ${server.name}`}
                                                                checked={server.enabled}
                                                                onCheckedChange={next => void toggle(server, Boolean(next))}
                                                            />
                                                        ) : (
                                                            <Badge variant={server.enabled ? 'success' : 'outline'}>
                                                                {server.enabled ? 'Enabled' : 'Disabled'}
                                                            </Badge>
                                                        )}
                                                    </TableCell>
                                                    <TableCell>{dateTime(server.updatedAt)}</TableCell>
                                                    {canManage && (
                                                        <TableCell className="space-x-2 text-right">
                                                            <Button size="sm" variant="outline" onClick={() => open({ kind: 'edit', server })}>
                                                                Edit
                                                            </Button>
                                                            <Button size="sm" variant="outline" onClick={() => open({ kind: 'secret', server })}>
                                                                Replace secret
                                                            </Button>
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
                    </div>
                </PageBlock>
            </PageLayout>

            <Dialog open={editor !== null} onOpenChange={next => (next ? undefined : close())}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>
                            {editor?.kind === 'create' && 'Add a BigBlueButton server'}
                            {editor?.kind === 'edit' && `Edit ${editor.server.name}`}
                            {editor?.kind === 'secret' && `Replace the secret of ${editor.server.name}`}
                        </DialogTitle>
                        <DialogDescription>
                            {editor?.kind === 'secret'
                                ? 'Paste the new shared secret from the server (bbb-conf --secret). Do not send it in tickets or chat.'
                                : 'The API URL ends in /bigbluebutton/api. Use https outside local development.'}
                        </DialogDescription>
                    </DialogHeader>
                    <div className="space-y-3">
                        {dialogError && <div className={ERROR_BOX}>{dialogError}</div>}
                        {editor?.kind !== 'secret' && (
                            <>
                                <div className="space-y-1">
                                    <label className="text-xs font-medium text-muted-foreground" htmlFor="bbb-name">
                                        Name
                                    </label>
                                    <Input id="bbb-name" value={name} onChange={event => setName(event.target.value)} />
                                </div>
                                <div className="space-y-1">
                                    <label className="text-xs font-medium text-muted-foreground" htmlFor="bbb-url">
                                        API URL
                                    </label>
                                    <Input
                                        id="bbb-url"
                                        placeholder="https://bbb.example.com/bigbluebutton/api"
                                        value={apiUrl}
                                        onChange={event => setApiUrl(event.target.value)}
                                    />
                                </div>
                                <div className="space-y-1">
                                    <label className="text-xs font-medium text-muted-foreground" htmlFor="bbb-algorithm">
                                        Checksum algorithm
                                    </label>
                                    <select
                                        id="bbb-algorithm"
                                        className="w-full rounded-md border bg-background px-3 py-2 text-sm"
                                        value={algorithm}
                                        onChange={event => setAlgorithm(event.target.value)}
                                    >
                                        {ALGORITHMS.map(value => (
                                            <option key={value} value={value}>
                                                {value}
                                            </option>
                                        ))}
                                    </select>
                                </div>
                                <div className="flex items-center gap-2">
                                    <Switch aria-label="Enabled" checked={enabled} onCheckedChange={next => setEnabled(Boolean(next))} />
                                    <span className="text-sm">Enabled</span>
                                </div>
                            </>
                        )}
                        {editor?.kind !== 'edit' && (
                            <div className="space-y-1">
                                <label className="text-xs font-medium text-muted-foreground" htmlFor="bbb-secret">
                                    Shared secret (at least {MIN_SECRET_LENGTH} characters)
                                </label>
                                <Input
                                    id="bbb-secret"
                                    type="password"
                                    autoComplete="new-password"
                                    value={secret}
                                    onChange={event => setSecret(event.target.value)}
                                />
                            </div>
                        )}
                    </div>
                    <DialogFooter>
                        <Button variant="outline" onClick={close} disabled={saving}>
                            Cancel
                        </Button>
                        <Button onClick={() => void submit()} disabled={!canSubmit}>
                            {editor?.kind === 'create' ? 'Add server' : 'Save'}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </Page>
    );
}
