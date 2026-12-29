import { getMetadataArgsStorage } from 'typeorm';
import { describe, expect, it } from 'vitest';
// Deep imports: Vendure does not re-export these helpers, and this spec only inspects entity metadata.
import { getIdColumnsFor } from '@vendure/core/dist/entity/entity-id.decorator';
import { setEntityIdStrategy } from '@vendure/core/dist/entity/set-entity-id-strategy';
import { DispatchZoneConfig } from '../entities/dispatch-zone-config.entity';

/**
 * `channelId` must be declared with `@EntityId()` so its column type follows the configured ID strategy
 * (the repository supports both the default and the testing strategy), like the BBB entities.
 */
describe('DispatchZoneConfig.channelId follows the ID strategy', () => {
    const columnType = () => {
        const cols = getMetadataArgsStorage().columns.filter(
            c => c.target === DispatchZoneConfig && c.propertyName === 'channelId',
        );
        return cols[cols.length - 1]?.options.type;
    };

    it('is registered as an EntityId column', () => {
        expect(getIdColumnsFor(DispatchZoneConfig).map(c => c.name)).toContain('channelId');
    });

    it('resolves to int for an incrementing strategy and varchar for a uuid strategy', () => {
        setEntityIdStrategy({ primaryKeyType: 'increment' } as any, [DispatchZoneConfig]);
        expect(columnType()).toBe('int');
        setEntityIdStrategy({ primaryKeyType: 'uuid' } as any, [DispatchZoneConfig]);
        expect(columnType()).toBe('varchar');
        setEntityIdStrategy({ primaryKeyType: 'increment' } as any, [DispatchZoneConfig]);
        expect(columnType()).toBe('int');
    });
});
