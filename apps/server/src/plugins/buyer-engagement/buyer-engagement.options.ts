import {
    DEFAULT_FAVORITES_MAX_PAGE_SIZE,
    DEFAULT_FAVORITES_PAGE_SIZE,
    DEFAULT_MAX_FAVORITES_PER_CUSTOMER,
} from './constants';

export interface BuyerEngagementPluginOptions {
    /**
     * Most Products one Customer can save. Passed from `vendure-config.ts`
     * (`FAVORITES_MAX_PER_CUSTOMER`). The cap is checked before each insert, so under concurrent
     * requests from the same Customer it can be exceeded by at most the number of simultaneous adds.
     */
    maxFavoritesPerCustomer?: number;
    /** Page size when the `favorites` query gets no `take`. */
    defaultPageSize?: number;
    /** Largest page the `favorites` query will return, whatever `take` asks for. */
    maxPageSize?: number;
}

export type ResolvedBuyerEngagementPluginOptions = Required<BuyerEngagementPluginOptions>;

function positiveInt(value: unknown, fallback: number): number {
    return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : fallback;
}

/** Anything that is not a positive whole number falls back to the default, so a bad env value cannot disable a limit. */
export function resolveBuyerEngagementOptions(
    options: BuyerEngagementPluginOptions = {},
): ResolvedBuyerEngagementPluginOptions {
    const maxPageSize = positiveInt(options.maxPageSize, DEFAULT_FAVORITES_MAX_PAGE_SIZE);
    return {
        maxFavoritesPerCustomer: positiveInt(
            options.maxFavoritesPerCustomer,
            DEFAULT_MAX_FAVORITES_PER_CUSTOMER,
        ),
        maxPageSize,
        defaultPageSize: Math.min(
            positiveInt(options.defaultPageSize, DEFAULT_FAVORITES_PAGE_SIZE),
            maxPageSize,
        ),
    };
}
