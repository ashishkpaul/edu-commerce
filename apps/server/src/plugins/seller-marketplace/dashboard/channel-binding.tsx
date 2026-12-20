import { LS_KEY_SELECTED_CHANNEL_TOKEN, useChannel } from '@/vdb/index.js';
import React, { createContext, useCallback, useContext } from 'react';

/**
 * Channel binding for Dashboard pages that read or change Channel-scoped data.
 *
 * The Dashboard changes Channel without reloading the browser page. It swaps the Channel token (read by every API
 * call at the moment it is sent) and refetches its own queries, but a page that loads data in its own effect keeps
 * what it loaded for the previous Channel. `ActiveChannelBound` renders its children with the active Channel as a
 * React key, so the page starts over on a switch: data, view scope, open dialogs and unsaved form values. Because
 * the old content is unmounted, a response that arrives late for the old Channel cannot reach the new page.
 *
 * Between the token swap and the key change there is a short gap (one request) in which the old form is still
 * mounted but calls already go to the new Channel. `useChannelWriteGuard` closes it for actions that act on "the
 * active Channel's seller": call it first and stop when it returns false.
 *
 * Use it only for Channel-scoped data. Pages that show global data (the seller category taxonomy) do not need it.
 * The server still decides what a request may touch from its own request context; this is not access control.
 */
const LoadedChannelTokenContext = createContext<string | undefined>(undefined);

export const STALE_CHANNEL_MESSAGE =
    'The active channel changed while this page was open. Nothing was saved. Wait for the page to reload for the new channel, then try again.';

function selectedChannelToken(): string | null {
    try {
        return localStorage.getItem(LS_KEY_SELECTED_CHANNEL_TOKEN);
    } catch {
        return null;
    }
}

export function ActiveChannelBound({ children }: Readonly<{ children: React.ReactNode }>) {
    const { activeChannel } = useChannel();
    if (!activeChannel) return null;
    return (
        <LoadedChannelTokenContext.Provider key={activeChannel.id} value={activeChannel.token}>
            {children}
        </LoadedChannelTokenContext.Provider>
    );
}

/** True while the Channel this page was loaded for is still the one API calls go to. */
export function useChannelWriteGuard(): () => boolean {
    const loadedToken = useContext(LoadedChannelTokenContext);
    return useCallback(
        () => loadedToken !== undefined && selectedChannelToken() === loadedToken,
        [loadedToken],
    );
}
