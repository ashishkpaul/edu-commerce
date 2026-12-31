import { describe, expect, it } from 'vitest';

import { SellerPickupPointReader } from '../../logistics/pickup-point-reader.service';
import { SellerPickupProfile } from '../../entities/seller-pickup-profile.entity';

/** A connection stub whose repositories answer from the maps below. No database. */
function readerWith(profile: Partial<SellerPickupProfile> | null, sellerStatus: string | undefined | 'no-seller') {
    const connection = {
        getRepository: (_ctx: unknown, entity: { name: string }) => ({
            findOne: async () => {
                if (entity === SellerPickupProfile) return profile;
                return sellerStatus === 'no-seller' ? null : { id: 3, customFields: { status: sellerStatus } };
            },
        }),
    };
    return new SellerPickupPointReader(connection as never);
}

const complete: Partial<SellerPickupProfile> = {
    sellerId: 3,
    channelId: 9,
    contactName: 'Shop Contact',
    contactPhone: '+919876543210',
    addressLine1: '1 Test Street',
    addressLine2: null,
    landmark: '  Near the temple ',
    city: 'Delhi',
    postalCode: '110001',
    latitude: 28.6139,
    longitude: 77.209,
};

describe('SellerPickupPointReader (the PICKUP_POINT_READER seam)', () => {
    it('returns the usable pickup point as a plain view', async () => {
        const view = await readerWith(complete, 'ACTIVE').readPickupPoint({}, 9);
        expect(view).toEqual({
            name: 'Shop Contact',
            phone: '+919876543210',
            addressLines: ['1 Test Street', 'Near the temple', 'Delhi'],
            pincode: '110001',
            latitude: 28.6139,
            longitude: 77.209,
        });
    });

    it('returns null for every unusable case, never a partial view', async () => {
        expect(await readerWith(null, 'ACTIVE').readPickupPoint({}, 9)).toBeNull(); // no profile
        expect(await readerWith({ ...complete, latitude: null }, 'ACTIVE').readPickupPoint({}, 9)).toBeNull(); // no location
        expect(await readerWith({ ...complete, longitude: null }, 'ACTIVE').readPickupPoint({}, 9)).toBeNull();
        expect(await readerWith(complete, 'SUSPENDED').readPickupPoint({}, 9)).toBeNull(); // may not trade
        expect(await readerWith(complete, 'REJECTED').readPickupPoint({}, 9)).toBeNull();
        expect(await readerWith(complete, 'no-seller').readPickupPoint({}, 9)).toBeNull();
    });

    it('a seller with no status yet is not blocked by the reader (eligibility is decided elsewhere)', async () => {
        expect(await readerWith(complete, undefined).readPickupPoint({}, 9)).not.toBeNull();
    });
});
