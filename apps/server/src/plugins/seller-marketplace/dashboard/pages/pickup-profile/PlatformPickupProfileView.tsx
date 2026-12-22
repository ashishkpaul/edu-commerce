import {
    Badge,
    Button,
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
    Input,
    Page,
    PageActionBar,
    PageBlock,
    PageLayout,
    PageTitle,
    api,
    usePermissions,
} from '@/vdb/index.js';
import React, { useEffect, useMemo, useState, useSyncExternalStore } from 'react';

import { SELLER_PICKUP_DIRECTORY_QUERY, SELLER_PICKUP_PROFILE_QUERY } from '../../gql/operations.js';
import {
    PlatformPickupController,
    filterDirectory,
    type DirectorySeller,
    type PlatformPickupProfile,
} from './platform-pickup-controller.js';

interface DirectoryResponse {
    sellerVerificationQueue: Array<{
        sellerId: string;
        sellerName: string;
        channelCode?: string | null;
        readiness?: { shipFromPostalCode?: string | null } | null;
    }>;
}

function createController(): PlatformPickupController {
    return new PlatformPickupController({
        async fetchDirectory(): Promise<DirectorySeller[]> {
            const res = await api.query<DirectoryResponse>(SELLER_PICKUP_DIRECTORY_QUERY);
            return (res.sellerVerificationQueue ?? []).map(item => ({
                sellerId: item.sellerId,
                sellerName: item.sellerName,
                channelCode: item.channelCode ?? null,
                shipFromPostalCode: item.readiness?.shipFromPostalCode ?? null,
            }));
        },
        async fetchProfile(sellerId: string): Promise<PlatformPickupProfile | null> {
            const res = await api.query<{ sellerPickupProfile: PlatformPickupProfile | null }>(
                SELLER_PICKUP_PROFILE_QUERY,
                { sellerId },
            );
            return res.sellerPickupProfile ?? null;
        },
    });
}

/**
 * Platform operators' read-only view of seller pickup profiles (DEC-097, ADR-017 §8.4). Shown only in the Default
 * Channel. Nothing here can change an address, a contact or a pickup point: the seller owns them and edits them
 * from the seller's own Channel. The caller renders this under `ActiveChannelBound`, so a Channel switch starts a
 * new controller and a reply for the previous Channel is ignored.
 */
export function PlatformPickupProfileView() {
    const { hasPermissions } = usePermissions();
    const allowed = hasPermissions(['ManageSellerVerification']);
    const [controller, setController] = useState<PlatformPickupController | null>(null);

    useEffect(() => {
        if (!allowed) return;
        const next = createController();
        setController(next);
        void next.loadDirectory();
        return () => {
            next.dispose();
        };
    }, [allowed]);

    return (
        <Page pageId="seller-marketplace-pickup-profile-platform">
            <PageTitle>Seller Pickup Profiles</PageTitle>
            <PageActionBar>
                <Button
                    variant="outline"
                    onClick={() => void controller?.loadDirectory()}
                    disabled={!controller}
                >
                    Refresh list
                </Button>
            </PageActionBar>
            <PageLayout>
                <PageBlock column="main" blockId="platform-pickup-profiles" layout="bare">
                    {!allowed ? (
                        <Notice tone="error">
                            Your role cannot view seller pickup profiles. Switch to your seller channel to
                            manage your own.
                        </Notice>
                    ) : controller ? (
                        <PlatformPickupContent controller={controller} />
                    ) : null}
                </PageBlock>
            </PageLayout>
        </Page>
    );
}

function PlatformPickupContent({ controller }: Readonly<{ controller: PlatformPickupController }>) {
    const state = useSyncExternalStore(controller.subscribe, controller.getState);
    const [query, setQuery] = useState('');
    const sellers = state.directory.status === 'ready' ? state.directory.sellers : [];
    const visible = useMemo(() => filterDirectory(sellers, query), [sellers, query]);

    return (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
            <Card>
                <CardHeader>
                    <CardTitle>Sellers</CardTitle>
                    <CardDescription>
                        Every provisioned seller. Pick one to see the pickup profile the seller saved. This
                        view is read-only.
                    </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                    <Input
                        value={query}
                        onChange={e => setQuery(e.target.value)}
                        placeholder="Search sellers"
                        disabled={state.directory.status !== 'ready'}
                    />
                    {state.directory.status === 'loading' && (
                        <p className="text-sm text-muted-foreground">Loading sellers…</p>
                    )}
                    {state.directory.status === 'error' && (
                        <Notice tone="error">
                            {state.directory.message}{' '}
                            <button
                                type="button"
                                className="underline"
                                onClick={() => void controller.loadDirectory()}
                            >
                                Retry
                            </button>
                        </Notice>
                    )}
                    {state.directory.status === 'ready' && visible.length === 0 && (
                        <p className="text-sm text-muted-foreground">
                            {sellers.length === 0 ? 'No sellers have been provisioned yet.' : 'No seller matches.'}
                        </p>
                    )}
                    <ul className="space-y-1">
                        {visible.map(seller => (
                            <li key={seller.sellerId}>
                                <button
                                    type="button"
                                    onClick={() => void controller.selectSeller(seller.sellerId)}
                                    aria-pressed={state.selectedSellerId === seller.sellerId}
                                    className={`w-full rounded-md border px-3 py-2 text-left text-sm ${
                                        state.selectedSellerId === seller.sellerId
                                            ? 'border-primary bg-accent'
                                            : 'hover:bg-accent/50'
                                    }`}
                                >
                                    <span className="block font-medium">{seller.sellerName}</span>
                                    <span className="block text-xs text-muted-foreground">
                                        {seller.channelCode ?? 'no channel'}
                                        {seller.shipFromPostalCode ? ` · ${seller.shipFromPostalCode}` : ''}
                                    </span>
                                </button>
                            </li>
                        ))}
                    </ul>
                </CardContent>
            </Card>
            <ProfilePanel controller={controller} sellers={sellers} />
        </div>
    );
}

function ProfilePanel({
    controller,
    sellers,
}: Readonly<{ controller: PlatformPickupController; sellers: DirectorySeller[] }>) {
    const state = useSyncExternalStore(controller.subscribe, controller.getState);
    const { profile } = state;
    const sellerName = sellers.find(s => s.sellerId === state.selectedSellerId)?.sellerName;

    return (
        <Card>
            <CardHeader>
                <CardTitle>{sellerName ? `${sellerName} · pickup profile` : 'Pickup profile'}</CardTitle>
                <CardDescription>
                    Read-only. The seller edits these details from their own channel; operators cannot change
                    the address, contact or pickup point.
                </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
                {profile.status === 'idle' && (
                    <p className="text-sm text-muted-foreground">Select a seller to see its pickup profile.</p>
                )}
                {profile.status === 'loading' && (
                    <p className="text-sm text-muted-foreground">Loading pickup profile…</p>
                )}
                {profile.status === 'error' && (
                    <Notice tone="error">
                        {profile.message}{' '}
                        <button type="button" className="underline" onClick={() => void controller.reloadSelected()}>
                            Retry
                        </button>
                    </Notice>
                )}
                {profile.status === 'none' && (
                    <p className="text-sm text-muted-foreground">
                        This seller has not saved a pickup profile yet.
                    </p>
                )}
                {profile.status === 'ready' && <ProfileDetails profile={profile.profile} />}
            </CardContent>
        </Card>
    );
}

function ProfileDetails({ profile }: Readonly<{ profile: PlatformPickupProfile }>) {
    const rows: Array<[string, string]> = [
        ['Contact name', profile.contactName],
        ['Contact phone', profile.contactPhone],
        ['Address line 1', profile.addressLine1],
        ['Address line 2', profile.addressLine2 ?? '—'],
        ['Landmark', profile.landmark ?? '—'],
        ['City', profile.city],
        ['District', profile.district],
        ['State code', profile.stateCode],
        ['Pincode', profile.postalCode],
    ];
    return (
        <div className="space-y-4">
            <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
                {rows.map(([label, value]) => (
                    <div key={label}>
                        <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
                        <dd>{value}</dd>
                    </div>
                ))}
            </dl>
            <div className="space-y-1 text-sm">
                <div className="flex items-center gap-2">
                    <span className="text-xs font-medium text-muted-foreground">Pickup point</span>
                    <Badge variant={profile.hasPickupPoint ? 'success' : 'warning'}>
                        {profile.hasPickupPoint ? 'Captured' : 'Not captured'}
                    </Badge>
                </div>
                {profile.hasPickupPoint && profile.latitude != null && profile.longitude != null && (
                    <p className="text-muted-foreground">
                        {profile.latitude.toFixed(5)}, {profile.longitude.toFixed(5)}
                        {profile.coordinateAccuracyM != null
                            ? ` (accuracy about ${Math.round(profile.coordinateAccuracyM)} m)`
                            : ''}
                        {profile.coordinatesCapturedAt
                            ? ` · captured ${new Date(profile.coordinatesCapturedAt).toLocaleString()}`
                            : ''}
                    </p>
                )}
            </div>
        </div>
    );
}

function Notice({ tone, children }: Readonly<{ tone: 'error'; children: React.ReactNode }>) {
    return (
        <div
            role="alert"
            className={
                tone === 'error'
                    ? 'rounded-md border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive'
                    : ''
            }
        >
            {children}
        </div>
    );
}
