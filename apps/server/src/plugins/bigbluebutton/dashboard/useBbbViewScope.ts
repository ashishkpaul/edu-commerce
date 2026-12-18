import { api } from '@/vdb/index.js';
import { useEffect, useState } from 'react';

import { BBB_VIEW_SCOPE_QUERY } from './gql/operations.js';

/**
 * Whether the signed-in user is looking at the whole platform (Default Channel) or at one seller Channel. The
 * server decides and already limits the data; this only shapes the page, so a seller is not offered a Channel
 * filter or columns that would be empty. `platform` is `undefined` until the answer arrives.
 */
export function useBbbViewScope(): { platform: boolean | undefined } {
    const [platform, setPlatform] = useState<boolean | undefined>(undefined);
    useEffect(() => {
        let cancelled = false;
        api.query<{ bbbViewScope: { platform: boolean } }>(BBB_VIEW_SCOPE_QUERY)
            .then(res => {
                if (!cancelled) setPlatform(Boolean(res.bbbViewScope?.platform));
            })
            .catch(() => {
                // Without an answer the page behaves as the narrower seller view: it never offers more.
                if (!cancelled) setPlatform(false);
            });
        return () => {
            cancelled = true;
        };
    }, []);
    return { platform };
}
