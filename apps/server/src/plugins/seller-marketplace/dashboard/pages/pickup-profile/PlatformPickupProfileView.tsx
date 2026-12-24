import {
    Badge,
    DataTable,
    DetailPageButton,
    FullWidthPageBlock,
    Page,
    PageBlock,
    PageLayout,
    PageTitle,
    api,
    useChannel,
    usePermissions,
} from '@/vdb/index.js';
import type { AnyRoute } from '@tanstack/react-router';
import type { ColumnDef } from '@tanstack/react-table';
import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import { ActiveChannelBound } from '../../channel-binding.js';

import { SELLER_PICKUP_DIRECTORY_QUERY, SELLER_PICKUP_PROFILE_QUERY } from '../../gql/operations.js';
import {
    PlatformPickupController,
    filterDirectory,
    pageDirectory,
    pickupProfileDetailRedirect,
    pickupProfileMode,
    type DirectorySeller,
    type PlatformPickupProfile,
    type PlatformPickupState,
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

const IDLE_STATE: PlatformPickupState = {
    directory: { status: 'loading' },
    selectedSellerId: null,
    profile: { status: 'idle' },
};
const noopSubscribe = () => () => undefined;
const idleState = () => IDLE_STATE;

/**
 * Creates the controller in an effect (so React's development double-mount gets a fresh, undisposed one), and
 * disposes it on unmount or when `enabled` changes. Returns the controller and its state; the state is idle until
 * the controller exists.
 */
function useController(
    enabled: boolean,
    start: (controller: PlatformPickupController) => void,
): { controller: PlatformPickupController | null; state: PlatformPickupState } {
    const [controller, setController] = useState<PlatformPickupController | null>(null);
    const startRef = useRef(start);
    startRef.current = start;
    useEffect(() => {
        if (!enabled) return;
        const next = createController();
        setController(next);
        startRef.current(next);
        return () => {
            next.dispose();
            setController(null);
        };
    }, [enabled]);
    const state = useSyncExternalStore(
        controller ? controller.subscribe : noopSubscribe,
        controller ? controller.getState : idleState,
    );
    return { controller, state };
}

/**
 * Platform operators' read-only view of seller pickup profiles (DEC-097, ADR-017 §8.4), as a native Vendure table.
 * Shown only in the Default Channel. Nothing here can change an address, a contact or a pickup point: the seller
 * owns them and edits them from the seller's own Channel. The caller renders this under `ActiveChannelBound`, so a
 * Channel switch starts a new controller and a reply for the previous Channel is ignored.
 *
 * The directory is one unpaginated array from the server, so search and paging happen in the browser.
 *
 * Vendure's `PageLayout` reads its blocks from its direct children (or one Fragment), so the blocks are written
 * inline here rather than inside helper components.
 */
export function PlatformPickupProfileView() {
    const { hasPermissions } = usePermissions();
    const allowed = hasPermissions(['ManageSellerVerification']);
    const { controller, state } = useController(allowed, c => void c.loadDirectory());
    const [query, setQuery] = useState('');
    const [page, setPage] = useState(1);
    const [perPage, setPerPage] = useState(PAGE_SIZES[0]);

    const sellers = state.directory.status === 'ready' ? state.directory.sellers : [];
    const matched = useMemo(() => filterDirectory(sellers, query), [sellers, query]);
    const view = useMemo(() => pageDirectory(matched, page, perPage), [matched, page, perPage]);

    const columns = useMemo<ColumnDef<DirectorySeller>[]>(
        () => [
            {
                id: 'sellerName',
                header: 'Seller',
                cell: ({ row }) => (
                    <DetailPageButton id={row.original.sellerId} label={row.original.sellerName} />
                ),
            },
            { id: 'channelCode', header: 'Channel', cell: ({ row }) => row.original.channelCode ?? '—' },
            {
                id: 'shipFromPostalCode',
                header: 'Ship-from pincode',
                cell: ({ row }) => row.original.shipFromPostalCode ?? '—',
            },
        ],
        [],
    );

    return (
        <Page pageId="seller-marketplace-pickup-profile-platform">
            <PageTitle>Seller Pickup Profiles</PageTitle>
            <PageLayout>
                {!allowed && (
                    <PageBlock column="main" blockId="platform-pickup-no-access" layout="bare">
                        <Notice>
                            Your role cannot view seller pickup profiles. Switch to your seller channel to manage
                            your own.
                        </Notice>
                    </PageBlock>
                )}
                {allowed && state.directory.status === 'error' && (
                    <PageBlock column="main" blockId="platform-pickup-error" layout="bare">
                        <Notice>
                            {state.directory.message}{' '}
                            <button
                                type="button"
                                className="underline"
                                onClick={() => void controller?.loadDirectory()}
                            >
                                Retry
                            </button>
                        </Notice>
                    </PageBlock>
                )}
                {allowed && (
                    <FullWidthPageBlock blockId="platform-pickup-profiles">
                        <DataTable
                            columns={columns}
                            data={view.rows}
                            totalItems={view.totalItems}
                            isLoading={state.directory.status === 'loading'}
                            page={view.page}
                            itemsPerPage={perPage}
                            disableViewOptions
                            searchPlaceholder="Search by seller, channel or pincode..."
                            onSearchTermChange={term => {
                                setQuery(term);
                                setPage(1);
                            }}
                            onPageChange={(_table, nextPage, nextPerPage) => {
                                setPage(nextPage);
                                setPerPage(nextPerPage);
                            }}
                            onRefresh={() => void controller?.loadDirectory()}
                        />
                    </FullWidthPageBlock>
                )}
            </PageLayout>
        </Page>
    );
}

const PAGE_SIZES = [10, 20, 30, 40, 50];

/**
 * One seller's pickup profile, read-only, for platform operators. Reached from the directory table. In a seller
 * Channel there is no platform view, so the page says so instead of loading another seller's data.
 */
export function PlatformPickupProfileDetailPage({ route }: Readonly<{ route: AnyRoute }>) {
    const { activeChannel } = useChannel();
    const navigate = route.useNavigate();
    // The Dashboard keeps the URL when the Channel changes. In a seller Channel this route is not valid, so move to
    // the landing page (the seller's own form). The page below keeps its own access check either way.
    const redirectTo = pickupProfileDetailRedirect(activeChannel?.code);
    useEffect(() => {
        if (redirectTo) {
            void navigate({ to: redirectTo, replace: true });
        }
    }, [redirectTo, navigate]);

    return (
        <ActiveChannelBound>
            <PlatformPickupProfileDetail sellerId={(route.useParams() as { sellerId: string }).sellerId} />
        </ActiveChannelBound>
    );
}

function PlatformPickupProfileDetail({ sellerId }: Readonly<{ sellerId: string }>) {
    const { activeChannel } = useChannel();
    const { hasPermissions } = usePermissions();
    const allowed = hasPermissions(['ManageSellerVerification']);
    const platform = pickupProfileMode(activeChannel?.code) === 'platform';
    const canView = allowed && platform;
    const { controller, state } = useController(canView, c => {
        void c.loadDirectory();
        void c.selectSeller(sellerId);
    });

    const sellerName =
        state.directory.status === 'ready'
            ? state.directory.sellers.find(s => s.sellerId === sellerId)?.sellerName
            : undefined;
    const { profile } = state;

    return (
        <Page pageId="seller-marketplace-pickup-profile-platform-detail">
            <PageTitle>{sellerName ? `${sellerName} · pickup profile` : 'Pickup profile'}</PageTitle>
            <PageLayout>
                {!canView && (
                    <PageBlock column="main" blockId="platform-pickup-detail-no-access" layout="bare">
                        <Notice>
                            Seller pickup profiles can be viewed by platform operators in the Default channel.
                            Sellers edit their own from their own channel.
                        </Notice>
                    </PageBlock>
                )}
                {canView && (
                    <PageBlock column="main" blockId="platform-pickup-detail-note" layout="bare">
                        <p className="text-sm text-muted-foreground">
                            Read-only. The seller edits these details from their own channel; operators cannot
                            change the address, contact or pickup point.
                        </p>
                        {profile.status === 'loading' && (
                            <p className="mt-2 text-sm text-muted-foreground">Loading pickup profile…</p>
                        )}
                        {profile.status === 'none' && (
                            <p className="mt-2 text-sm text-muted-foreground">
                                This seller has not saved a pickup profile yet.
                            </p>
                        )}
                        {profile.status === 'error' && (
                            <div className="mt-2">
                                <Notice>
                                    {profile.message}{' '}
                                    <button
                                        type="button"
                                        className="underline"
                                        onClick={() => void controller?.reloadSelected()}
                                    >
                                        Retry
                                    </button>
                                </Notice>
                            </div>
                        )}
                    </PageBlock>
                )}
                {canView && profile.status === 'ready' && (
                    <>
                        <PageBlock column="main" blockId="platform-pickup-contact" title="Contact">
                            <Fields
                                rows={[
                                    ['Contact name', profile.profile.contactName],
                                    ['Contact phone', profile.profile.contactPhone],
                                ]}
                            />
                        </PageBlock>
                        <PageBlock column="main" blockId="platform-pickup-address" title="Address">
                            <Fields
                                rows={[
                                    ['Address line 1', profile.profile.addressLine1],
                                    ['Address line 2', profile.profile.addressLine2 ?? '—'],
                                    ['Landmark', profile.profile.landmark ?? '—'],
                                    ['City', profile.profile.city],
                                    ['District', profile.profile.district],
                                    ['State code', profile.profile.stateCode],
                                    ['Pincode', profile.profile.postalCode],
                                ]}
                            />
                        </PageBlock>
                        <PageBlock column="side" blockId="platform-pickup-point" title="Pickup point">
                            <PickupPoint profile={profile.profile} />
                        </PageBlock>
                    </>
                )}
            </PageLayout>
        </Page>
    );
}

function PickupPoint({ profile }: Readonly<{ profile: PlatformPickupProfile }>) {
    return (
        <div className="space-y-2 text-sm">
            <Badge variant={profile.hasPickupPoint ? 'success' : 'warning'}>
                {profile.hasPickupPoint ? 'Captured' : 'Not captured'}
            </Badge>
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
    );
}

function Fields({ rows }: Readonly<{ rows: Array<[string, string]> }>) {
    return (
        <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
            {rows.map(([label, value]) => (
                <div key={label}>
                    <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
                    <dd className="break-words">{value}</dd>
                </div>
            ))}
        </dl>
    );
}

function Notice({ children }: Readonly<{ children: React.ReactNode }>) {
    return (
        <div
            role="alert"
            className="rounded-md border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
            {children}
        </div>
    );
}
