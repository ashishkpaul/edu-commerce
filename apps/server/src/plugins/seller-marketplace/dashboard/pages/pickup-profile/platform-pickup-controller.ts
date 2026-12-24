import { DEFAULT_CHANNEL_CODE } from '@vendure/common/lib/shared-constants';

/**
 * State and request handling for the read-only platform Pickup Profile view (DEC-097).
 *
 * This file has no React and no Dashboard imports on purpose, so the rules that matter (which view a Channel gets,
 * which response may update the screen) run in plain unit tests. The page owns one controller per mounted page.
 * `ActiveChannelBound` remounts the page when the Dashboard's Channel changes, which disposes the old controller:
 * from then on nothing that was still in flight for the old Channel can change what is shown.
 */

export type PickupProfileMode = 'platform' | 'seller' | 'unknown';

/**
 * Default Channel: platform operators inspect every seller's pickup profile (read-only). Any other Channel: the
 * existing seller self-service form. No Channel yet: render nothing until one is known.
 */
export function pickupProfileMode(channelCode: string | null | undefined): PickupProfileMode {
    if (!channelCode) return 'unknown';
    return channelCode === DEFAULT_CHANNEL_CODE ? 'platform' : 'seller';
}

/** The Pickup Profile landing page. It is the directory in the Default Channel and the seller's own form elsewhere. */
export const PICKUP_PROFILE_LANDING_PATH = '/marketplace/pickup-profile';

/**
 * Where to send the user from the operator-only seller detail route (`/marketplace/pickup-profile/:sellerId`).
 * The Dashboard keeps the URL when the Channel is switched, so a seller Channel can end up on a route that only
 * exists for the Default Channel. Returns the landing page for a seller Channel and `null` otherwise. This only
 * moves the user to a valid page; the detail page's own permission and Channel check still decides what it shows.
 */
export function pickupProfileDetailRedirect(channelCode: string | null | undefined): string | null {
    return pickupProfileMode(channelCode) === 'seller' ? PICKUP_PROFILE_LANDING_PATH : null;
}

export interface DirectorySeller {
    sellerId: string;
    sellerName: string;
    channelCode?: string | null;
    shipFromPostalCode?: string | null;
}

export interface PlatformPickupProfile {
    sellerId: string;
    contactName: string;
    contactPhone: string;
    addressLine1: string;
    addressLine2?: string | null;
    landmark?: string | null;
    city: string;
    district: string;
    stateCode: string;
    postalCode: string;
    latitude?: number | null;
    longitude?: number | null;
    coordinateAccuracyM?: number | null;
    coordinatesCapturedAt?: string | null;
    hasPickupPoint: boolean;
    updatedAt?: string | null;
}

export type DirectoryState =
    | { status: 'loading' }
    | { status: 'ready'; sellers: DirectorySeller[] }
    | { status: 'error'; message: string };

export type ProfileState =
    | { status: 'idle' }
    | { status: 'loading'; sellerId: string }
    | { status: 'ready'; sellerId: string; profile: PlatformPickupProfile }
    /** The seller exists but has not saved a pickup profile yet. Not an error. */
    | { status: 'none'; sellerId: string }
    | { status: 'error'; sellerId: string; message: string };

export interface PlatformPickupState {
    directory: DirectoryState;
    selectedSellerId: string | null;
    profile: ProfileState;
}

export interface PlatformPickupDeps {
    fetchDirectory(): Promise<DirectorySeller[]>;
    /** Resolves to null when the seller has no pickup profile yet. */
    fetchProfile(sellerId: string): Promise<PlatformPickupProfile | null>;
}

function messageOf(err: unknown, fallback: string): string {
    return err instanceof Error && err.message ? err.message : fallback;
}

export class PlatformPickupController {
    private state: PlatformPickupState = {
        directory: { status: 'loading' },
        selectedSellerId: null,
        profile: { status: 'idle' },
    };
    private readonly listeners = new Set<() => void>();
    private directorySeq = 0;
    private profileSeq = 0;
    private disposed = false;

    constructor(private readonly deps: PlatformPickupDeps) {}

    /** Arrow properties so they can be passed straight to `useSyncExternalStore`. */
    readonly getState = (): PlatformPickupState => this.state;

    readonly subscribe = (listener: () => void): (() => void) => {
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
        };
    };

    /** Stop accepting results. Called when the page unmounts, including on a Channel switch. */
    dispose(): void {
        this.disposed = true;
        this.listeners.clear();
    }

    async loadDirectory(): Promise<void> {
        if (this.disposed) return;
        const seq = ++this.directorySeq;
        this.set({ directory: { status: 'loading' } });
        try {
            const sellers = await this.deps.fetchDirectory();
            if (this.stale(seq, this.directorySeq)) return;
            this.set({ directory: { status: 'ready', sellers } });
        } catch (err) {
            if (this.stale(seq, this.directorySeq)) return;
            this.set({
                directory: { status: 'error', message: messageOf(err, 'Unable to load the seller list.') },
            });
        }
    }

    /** Selecting another seller supersedes any profile request still in flight for the previous one. */
    async selectSeller(sellerId: string): Promise<void> {
        if (this.disposed) return;
        const seq = ++this.profileSeq;
        this.set({ selectedSellerId: sellerId, profile: { status: 'loading', sellerId } });
        try {
            const profile = await this.deps.fetchProfile(sellerId);
            if (this.stale(seq, this.profileSeq)) return;
            this.set({
                profile: profile
                    ? { status: 'ready', sellerId, profile }
                    : { status: 'none', sellerId },
            });
        } catch (err) {
            if (this.stale(seq, this.profileSeq)) return;
            this.set({
                profile: {
                    status: 'error',
                    sellerId,
                    message: messageOf(err, 'Unable to load the pickup profile.'),
                },
            });
        }
    }

    /** Re-request the selected seller's profile (the page's Retry and Refresh actions). */
    async reloadSelected(): Promise<void> {
        const { selectedSellerId } = this.state;
        if (selectedSellerId) await this.selectSeller(selectedSellerId);
    }

    private stale(seq: number, current: number): boolean {
        return this.disposed || seq !== current;
    }

    private set(patch: Partial<PlatformPickupState>): void {
        this.state = { ...this.state, ...patch };
        this.listeners.forEach(listener => listener());
    }
}

/** Case-insensitive match on seller name, Channel code or ship-from pincode. */
export function filterDirectory(sellers: DirectorySeller[], query: string): DirectorySeller[] {
    const needle = query.trim().toLowerCase();
    if (!needle) return sellers;
    return sellers.filter(s =>
        [s.sellerName, s.channelCode ?? '', s.shipFromPostalCode ?? ''].some(v =>
            v.toLowerCase().includes(needle),
        ),
    );
}

/**
 * One page of the directory, sorted by seller name. The directory is a single unpaginated array from the server
 * (`sellerVerificationQueue`), so the native table pages it here, in the browser. `page` is 1-based and is clamped
 * into range, so a search that shrinks the list never leaves the table on a page that no longer exists.
 */
export function pageDirectory(
    sellers: DirectorySeller[],
    page: number,
    perPage: number,
): { rows: DirectorySeller[]; page: number; totalItems: number } {
    const size = Math.max(1, Math.floor(perPage) || 1);
    const sorted = [...sellers].sort((a, b) => a.sellerName.localeCompare(b.sellerName));
    const lastPage = Math.max(1, Math.ceil(sorted.length / size));
    const current = Math.min(Math.max(1, Math.floor(page) || 1), lastPage);
    return {
        rows: sorted.slice((current - 1) * size, current * size),
        page: current,
        totalItems: sorted.length,
    };
}
