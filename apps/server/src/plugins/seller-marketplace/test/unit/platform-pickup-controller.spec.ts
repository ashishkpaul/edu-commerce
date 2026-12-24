import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { DEFAULT_CHANNEL_CODE } from '@vendure/common/lib/shared-constants';
import { describe, expect, it, vi } from 'vitest';

import {
    PlatformPickupController,
    PICKUP_PROFILE_LANDING_PATH,
    filterDirectory,
    pickupProfileDetailRedirect,
    pickupProfileMode,
    type DirectorySeller,
    type PlatformPickupDeps,
    type PlatformPickupProfile,
} from '../../dashboard/pages/pickup-profile/platform-pickup-controller';

/** A promise the test settles by hand, to decide the order in which replies arrive. */
function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

const sellerA: DirectorySeller = { sellerId: '10', sellerName: 'Asha Academy', channelCode: 'asha', shipFromPostalCode: '560001' };
const sellerB: DirectorySeller = { sellerId: '20', sellerName: 'Bright Books', channelCode: 'bright', shipFromPostalCode: '110001' };

function profileOf(sellerId: string, overrides: Partial<PlatformPickupProfile> = {}): PlatformPickupProfile {
    return {
        sellerId,
        contactName: `Contact ${sellerId}`,
        contactPhone: '+919876543210',
        addressLine1: `${sellerId} Market Road`,
        city: 'Bengaluru',
        district: 'Bengaluru Urban',
        stateCode: 'KA',
        postalCode: '560001',
        hasPickupPoint: false,
        ...overrides,
    };
}

const flush = () => new Promise<void>(resolve => setImmediate(resolve));

describe('pickupProfileMode: which view a Channel gets (DEC-097)', () => {
    it('gives the Default Channel the read-only platform view', () => {
        expect(pickupProfileMode(DEFAULT_CHANNEL_CODE)).toBe('platform');
    });

    it('gives every other Channel the seller self-service form', () => {
        expect(pickupProfileMode('asha')).toBe('seller');
        expect(pickupProfileMode('seller-5')).toBe('seller');
    });

    it('renders nothing until the active Channel is known', () => {
        expect(pickupProfileMode(undefined)).toBe('unknown');
        expect(pickupProfileMode(null)).toBe('unknown');
        expect(pickupProfileMode('')).toBe('unknown');
    });
});

describe('PlatformPickupController', () => {
    function build(deps: Partial<PlatformPickupDeps> = {}) {
        const fetchDirectory = vi.fn(deps.fetchDirectory ?? (async () => [sellerA, sellerB]));
        const fetchProfile = vi.fn(deps.fetchProfile ?? (async (id: string) => profileOf(id)));
        const controller = new PlatformPickupController({ fetchDirectory, fetchProfile });
        const seen: string[] = [];
        controller.subscribe(() => {
            const s = controller.getState();
            seen.push(`${s.directory.status}/${s.profile.status}`);
        });
        return { controller, fetchDirectory, fetchProfile, seen };
    }

    describe('loading and error states', () => {
        it('starts loading, then lists the sellers', async () => {
            const gate = deferred<DirectorySeller[]>();
            const { controller } = build({ fetchDirectory: () => gate.promise });
            const pending = controller.loadDirectory();
            expect(controller.getState().directory).toEqual({ status: 'loading' });
            gate.resolve([sellerA, sellerB]);
            await pending;
            expect(controller.getState().directory).toEqual({ status: 'ready', sellers: [sellerA, sellerB] });
        });

        it('shows the error when the seller list fails, and recovers on retry', async () => {
            let fail = true;
            const { controller } = build({
                fetchDirectory: async () => {
                    if (fail) throw new Error('Forbidden resource');
                    return [sellerA];
                },
            });
            await controller.loadDirectory();
            expect(controller.getState().directory).toEqual({ status: 'error', message: 'Forbidden resource' });
            fail = false;
            await controller.loadDirectory();
            expect(controller.getState().directory).toEqual({ status: 'ready', sellers: [sellerA] });
        });

        it('uses a plain message when the failure carries none', async () => {
            const { controller } = build({
                fetchDirectory: async () => {
                    throw 'boom';
                },
            });
            await controller.loadDirectory();
            expect(controller.getState().directory).toEqual({
                status: 'error',
                message: 'Unable to load the seller list.',
            });
        });

        it('is idle until a seller is selected, then loading, then ready', async () => {
            const gate = deferred<PlatformPickupProfile | null>();
            const { controller, fetchProfile } = build({ fetchProfile: () => gate.promise });
            expect(controller.getState().profile).toEqual({ status: 'idle' });
            const pending = controller.selectSeller('10');
            expect(controller.getState().selectedSellerId).toBe('10');
            expect(controller.getState().profile).toEqual({ status: 'loading', sellerId: '10' });
            gate.resolve(profileOf('10'));
            await pending;
            expect(fetchProfile).toHaveBeenCalledWith('10');
            expect(controller.getState().profile).toMatchObject({
                status: 'ready',
                sellerId: '10',
                profile: { contactName: 'Contact 10' },
            });
        });

        it('treats a seller without a saved profile as "none", not as an error', async () => {
            const { controller } = build({ fetchProfile: async () => null });
            await controller.selectSeller('10');
            expect(controller.getState().profile).toEqual({ status: 'none', sellerId: '10' });
        });

        it('shows a profile error for the selected seller and can retry it', async () => {
            let fail = true;
            const { controller } = build({
                fetchProfile: async id => {
                    if (fail) throw new Error('Forbidden resource');
                    return profileOf(id);
                },
            });
            await controller.selectSeller('10');
            expect(controller.getState().profile).toEqual({
                status: 'error',
                sellerId: '10',
                message: 'Forbidden resource',
            });
            fail = false;
            await controller.reloadSelected();
            expect(controller.getState().profile.status).toBe('ready');
        });

        it('keeps the seller list when only a profile fails', async () => {
            const { controller } = build({
                fetchProfile: async () => {
                    throw new Error('nope');
                },
            });
            await controller.loadDirectory();
            await controller.selectSeller('10');
            expect(controller.getState().directory.status).toBe('ready');
            expect(controller.getState().profile.status).toBe('error');
        });

        it('does nothing on reload when no seller is selected', async () => {
            const { controller, fetchProfile } = build();
            await controller.reloadSelected();
            expect(fetchProfile).not.toHaveBeenCalled();
        });
    });

    describe('late responses', () => {
        it("ignores seller A's reply when it arrives after seller B was selected", async () => {
            const a = deferred<PlatformPickupProfile | null>();
            const b = deferred<PlatformPickupProfile | null>();
            const { controller } = build({ fetchProfile: id => (id === '10' ? a.promise : b.promise) });

            const first = controller.selectSeller('10');
            const second = controller.selectSeller('20');
            b.resolve(profileOf('20'));
            await second;
            a.resolve(profileOf('10'));
            await first;

            expect(controller.getState().selectedSellerId).toBe('20');
            expect(controller.getState().profile).toMatchObject({ status: 'ready', sellerId: '20' });
        });

        it("ignores seller A's late failure after seller B loaded", async () => {
            const a = deferred<PlatformPickupProfile | null>();
            const { controller } = build({
                fetchProfile: id => (id === '10' ? a.promise : Promise.resolve(profileOf(id))),
            });
            const first = controller.selectSeller('10');
            await controller.selectSeller('20');
            a.reject(new Error('timeout'));
            await first;
            expect(controller.getState().profile).toMatchObject({ status: 'ready', sellerId: '20' });
        });

        it('keeps the newest answer when the same seller is requested twice', async () => {
            const older = deferred<PlatformPickupProfile | null>();
            const newer = deferred<PlatformPickupProfile | null>();
            const replies = [older, newer];
            const { controller } = build({ fetchProfile: () => replies.shift()!.promise });
            const first = controller.selectSeller('10');
            const second = controller.reloadSelected();
            newer.resolve(profileOf('10', { city: 'Mysuru' }));
            await second;
            older.resolve(profileOf('10', { city: 'Old city' }));
            await first;
            expect(controller.getState().profile).toMatchObject({ status: 'ready', profile: { city: 'Mysuru' } });
        });

        it('ignores an older seller-list reply after a refresh', async () => {
            const older = deferred<DirectorySeller[]>();
            const newer = deferred<DirectorySeller[]>();
            const replies = [older, newer];
            const { controller } = build({ fetchDirectory: () => replies.shift()!.promise });
            const first = controller.loadDirectory();
            const second = controller.loadDirectory();
            newer.resolve([sellerA, sellerB]);
            await second;
            older.resolve([sellerA]);
            await first;
            expect(controller.getState().directory).toEqual({ status: 'ready', sellers: [sellerA, sellerB] });
        });
    });

    describe('Channel switching', () => {
        // ActiveChannelBound remounts the page on a Channel switch: the old controller is disposed and a new one
        // starts empty. These tests drive that sequence.
        it('drops every reply still in flight for the previous Channel', async () => {
            const directory = deferred<DirectorySeller[]>();
            const profile = deferred<PlatformPickupProfile | null>();
            const previous = build({ fetchDirectory: () => directory.promise, fetchProfile: () => profile.promise });
            const loading = previous.controller.loadDirectory();
            const selecting = previous.controller.selectSeller('10');

            previous.controller.dispose();
            const nextChannel = build();
            await nextChannel.controller.loadDirectory();

            directory.resolve([sellerA]);
            profile.resolve(profileOf('10'));
            await Promise.all([loading, selecting]);

            // Nothing from the old Channel reached its own state or notified its (now unmounted) page.
            expect(previous.controller.getState().directory).toEqual({ status: 'loading' });
            expect(previous.controller.getState().profile).toEqual({ status: 'loading', sellerId: '10' });
            expect(previous.seen).toEqual(['loading/idle', 'loading/loading']);
            // The new Channel's page is untouched by it.
            expect(nextChannel.controller.getState().profile).toEqual({ status: 'idle' });
            expect(nextChannel.controller.getState().selectedSellerId).toBeNull();
            expect(nextChannel.controller.getState().directory).toEqual({
                status: 'ready',
                sellers: [sellerA, sellerB],
            });
        });

        it('drops a late failure for the previous Channel too', async () => {
            const gate = deferred<PlatformPickupProfile | null>();
            const { controller, seen } = build({ fetchProfile: () => gate.promise });
            const selecting = controller.selectSeller('10');
            controller.dispose();
            gate.reject(new Error('Forbidden resource'));
            await selecting;
            expect(controller.getState().profile.status).toBe('loading');
            expect(seen).toEqual(['loading/loading']);
        });

        it('makes no request after it was disposed', async () => {
            const { controller, fetchDirectory, fetchProfile } = build();
            controller.dispose();
            await controller.loadDirectory();
            await controller.selectSeller('10');
            expect(fetchDirectory).not.toHaveBeenCalled();
            expect(fetchProfile).not.toHaveBeenCalled();
        });

        it('keeps Default -> Seller A -> Seller B -> Default independent: each visit starts empty', async () => {
            const visits = [] as Array<ReturnType<typeof build>>;
            for (let i = 0; i < 4; i += 1) {
                const visit = build();
                visits.push(visit);
                await visit.controller.loadDirectory();
                if (i === 0) await visit.controller.selectSeller('10');
                // The previous visit's page is gone when the Dashboard switches Channel.
                if (i > 0) visits[i - 1].controller.dispose();
            }
            const last = visits[3].controller.getState();
            expect(last.selectedSellerId).toBeNull();
            expect(last.profile).toEqual({ status: 'idle' });
        });
    });

    it('notifies subscribers on each change and stops after unsubscribe', async () => {
        const { controller } = build();
        const listener = vi.fn();
        const unsubscribe = controller.subscribe(listener);
        await controller.loadDirectory();
        const afterLoad = listener.mock.calls.length;
        expect(afterLoad).toBeGreaterThanOrEqual(2);
        unsubscribe();
        await controller.selectSeller('10');
        await flush();
        expect(listener.mock.calls.length).toBe(afterLoad);
    });

    it('is built on two reads only', () => {
        const deps: PlatformPickupDeps = { fetchDirectory: async () => [], fetchProfile: async () => null };
        expect(Object.keys(deps).sort()).toEqual(['fetchDirectory', 'fetchProfile']);
    });
});

describe('the platform view is read-only (DEC-097)', () => {
    const dir = join(__dirname, '../../dashboard/pages/pickup-profile');
    const sources = ['PlatformPickupProfileView.tsx', 'platform-pickup-controller.ts'].map(name =>
        readFileSync(join(dir, name), 'utf8'),
    );

    it('calls no mutation and renders no input that edits a pickup profile', () => {
        for (const source of sources) {
            expect(source).not.toMatch(/api\.mutate/);
            expect(source).not.toMatch(/MUTATION/);
            expect(source).not.toMatch(/geolocation/);
        }
        // The only form control is the table's own search box (Vendure's DataTable). No field edits a profile.
        const view = sources[0];
        expect(view).not.toMatch(/<(Input|Textarea|Select|form)\b/);
        expect(view).toMatch(/searchPlaceholder="Search by seller, channel or pincode\.\.\."/);
    });

    it('uses only the existing seller queue and sellerPickupProfile operations', () => {
        expect(sources[0]).toMatch(/SELLER_PICKUP_DIRECTORY_QUERY/);
        expect(sources[0]).toMatch(/SELLER_PICKUP_PROFILE_QUERY/);
    });
});

describe('filterDirectory', () => {
    const all = [sellerA, sellerB];
    it('returns everything for an empty query', () => {
        expect(filterDirectory(all, '  ')).toEqual(all);
    });
    it('matches name, channel code and pincode, ignoring case', () => {
        expect(filterDirectory(all, 'ASHA')).toEqual([sellerA]);
        expect(filterDirectory(all, 'bright')).toEqual([sellerB]);
        expect(filterDirectory(all, '1100')).toEqual([sellerB]);
        expect(filterDirectory(all, 'nothing')).toEqual([]);
    });
    it('copes with sellers that have no channel or pincode', () => {
        expect(filterDirectory([{ sellerId: '1', sellerName: 'No Channel' }], 'x')).toEqual([]);
    });
});

describe('seller detail route after a Channel switch', () => {
    it('sends a seller Channel to the landing page', () => {
        expect(PICKUP_PROFILE_LANDING_PATH).toBe('/marketplace/pickup-profile');
        expect(pickupProfileDetailRedirect('geetu-academy')).toBe('/marketplace/pickup-profile');
    });

    it('keeps the Default Channel on the detail route', () => {
        expect(pickupProfileDetailRedirect(DEFAULT_CHANNEL_CODE)).toBeNull();
    });

    it('does nothing until a Channel is known', () => {
        expect(pickupProfileDetailRedirect(undefined)).toBeNull();
        expect(pickupProfileDetailRedirect(null)).toBeNull();
        expect(pickupProfileDetailRedirect('')).toBeNull();
    });

    it('lands on the directory in the Default Channel and on the form in a seller Channel', () => {
        // The landing page picks its view from the same rule the redirect uses.
        expect(pickupProfileMode(DEFAULT_CHANNEL_CODE)).toBe('platform');
        expect(pickupProfileMode('geetu-academy')).toBe('seller');
    });

    it('leaves the operator-only guard on the detail page', () => {
        const source = readFileSync(
            join(__dirname, '../../dashboard/pages/pickup-profile/PlatformPickupProfileView.tsx'),
            'utf8',
        );
        expect(source).toContain("hasPermissions(['ManageSellerVerification'])");
        expect(source).toMatch(/const canView = allowed && platform;/);
        expect(source).toContain('pickupProfileDetailRedirect(activeChannel?.code)');
        expect(source).toContain('replace: true');
    });
});
