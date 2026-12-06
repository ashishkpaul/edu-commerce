import {cacheLife, cacheTag} from 'next/cache';
import {query} from '@/platform/vendure/api';
import {GetTopCollectionsQuery} from './graphql';

export async function getTopCollections(locale: string) {
    'use cache';
    cacheLife('days');
    cacheTag(`collections-${locale}`);

    try {
        const result = await query(GetTopCollectionsQuery, undefined, {languageCode: locale});
        return result.data.collections.items;
    } catch {
        // Vendure API unreachable (e.g. during `next build` without a running server).
        // Return an empty list so static generation succeeds; the cache is populated
        // with real data on the first runtime request.
        return [];
    }
}
