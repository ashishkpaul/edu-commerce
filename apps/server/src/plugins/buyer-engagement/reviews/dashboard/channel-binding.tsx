import { useChannel } from '@/vdb/index.js';
import React from 'react';

/**
 * Starts a Channel-scoped page over when the Dashboard's active Channel changes. The Dashboard switches Channel
 * without reloading the browser page, so a page that loads its own data would otherwise keep showing the previous
 * Channel's. The old content is unmounted, so a late response for the old Channel cannot reach the new page.
 * The server still decides what a request may touch from its own request context.
 */
export function ActiveChannelBound({ children }: Readonly<{ children: React.ReactNode }>) {
    const { activeChannel } = useChannel();
    if (!activeChannel) return null;
    return <React.Fragment key={activeChannel.id}>{children}</React.Fragment>;
}
