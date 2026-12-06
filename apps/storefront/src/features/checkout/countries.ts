import {cacheLife, cacheTag} from 'next/cache';
import {query} from '@/platform/vendure/api';
import {GetAvailableCountriesQuery} from './graphql';

export async function getAvailableCountriesCached(locale: string) {
    'use cache';
    cacheLife('max');
    cacheTag(`countries-${locale}`);

    try {
        const result = await query(GetAvailableCountriesQuery, undefined, {languageCode: locale});
        return result.data.availableCountries || [];
    } catch {
        // Vendure API unreachable during `next build`. Return empty list.
        return [];
    }
}
