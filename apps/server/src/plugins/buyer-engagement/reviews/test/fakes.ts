import { vi } from 'vitest';

/** A query builder whose every chained call returns itself and whose terminal calls return canned values. */
export function fakeQb(result: { getOne?: unknown; getMany?: unknown[]; getCount?: number; getRawMany?: unknown[]; getRawOne?: unknown; execute?: unknown } = {}) {
    const calls: Record<string, unknown[][]> = {};
    const terminals: Record<string, () => Promise<unknown>> = {
        getOne: async () => result.getOne ?? null,
        getMany: async () => result.getMany ?? [],
        getCount: async () => result.getCount ?? 0,
        getRawMany: async () => result.getRawMany ?? [],
        getRawOne: async () => result.getRawOne,
        execute: async () => result.execute ?? { affected: 1 },
    };
    const qb: any = new Proxy(
        {},
        {
            get: (_target, prop: string) => {
                if (prop === 'calls') return calls;
                if (prop in terminals) return terminals[prop];
                return (...args: unknown[]) => {
                    (calls[prop] ??= []).push(args);
                    return qb;
                };
            },
        },
    );
    return qb as { calls: Record<string, unknown[][]> } & Record<string, any>;
}

/** `TransactionalConnection` double: repositories are looked up by entity class or entity name. */
export function fakeConnection(repositories: Map<unknown, unknown>, hasMetadata = true) {
    return {
        getRepository: vi.fn((ctxOrEntity: unknown, entity?: unknown) => {
            const key = entity ?? ctxOrEntity;
            const repo = repositories.get(key);
            if (!repo) {
                throw new Error(`No fake repository for ${String((key as { name?: string })?.name ?? key)}`);
            }
            return repo;
        }),
        rawConnection: { hasMetadata: vi.fn(() => hasMetadata) },
    } as any;
}

export const ctx = (channelId: number | string = 2) => ({ channelId, activeUserId: 9, channel: { id: channelId } }) as any;
