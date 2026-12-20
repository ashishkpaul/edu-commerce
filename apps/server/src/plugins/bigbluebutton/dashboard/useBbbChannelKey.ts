import { useChannel } from '@/vdb/index.js';

/**
 * The Dashboard's active Channel, as a React `key`. The Dashboard changes Channel without reloading the browser
 * page: it swaps the Channel token and refetches its own queries, but a page that loads data in its own effect
 * keeps showing what it loaded for the previous Channel. Rendering a page's content with this key makes it start
 * over (data, scope, open dialogs, anything typed) whenever the Channel changes, so a Super Admin who switches
 * from the Default Channel to a seller Channel sees the seller view at once, and never the platform data.
 */
export function useBbbChannelKey(): string {
    const { activeChannel } = useChannel();
    return activeChannel?.id ?? 'no-channel';
}
