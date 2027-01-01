import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative } from 'path';

import { describe, expect, it } from 'vitest';

/**
 * PR A check A2: the module boundaries of ADR-020 section 3, as an offline source scan.
 *   - `seller-marketplace` imports nothing from `fulfilment-dispatch` (so provider failures cannot leak into
 *     seller reliability through a back door).
 *   - `fulfilment-contracts` is dependency-free: it imports only files inside its own folder, and neither plugin.
 *   - `fulfilment-dispatch` does not import or query seller-owned tables: no import of seller-marketplace
 *     entities or services, and no seller table names in its source.
 */
const PLUGINS = join(__dirname, '../..');

function walk(dir: string): string[] {
    return readdirSync(dir).flatMap(name => {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) return name === 'node_modules' ? [] : walk(p);
        return /\.(ts|tsx)$/.test(name) ? [p] : [];
    });
}

/** Module specifiers of import/export-from/require/dynamic import, with comments removed. */
function specifiers(file: string): string[] {
    const src = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    const out: string[] = [];
    for (const m of src.matchAll(/(?:from|import|require)\s*\(?\s*['"]([^'"]+)['"]/g)) out.push(m[1]);
    return out;
}

const rel = (f: string) => relative(PLUGINS, f);
const sourceOf = (plugin: string) => walk(join(PLUGINS, plugin)).filter(f => !/\/test\//.test(f));

describe('FulfilmentDispatchPlugin module boundaries (ADR-020 section 3)', () => {
    it('seller-marketplace imports nothing from fulfilment-dispatch', () => {
        const offenders = walk(join(PLUGINS, 'seller-marketplace'))
            .filter(f => specifiers(f).some(s => /fulfilment-dispatch/.test(s)))
            .map(rel);
        expect(offenders).toEqual([]);
    });

    it('seller-marketplace takes only the pickup-point and seller-channel seams from fulfilment-contracts', () => {
        const taken = new Set<string>();
        for (const f of walk(join(PLUGINS, 'seller-marketplace')).filter(f => !/\/test\//.test(f))) {
            const src = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
            for (const m of src.matchAll(/import\s*\{([^}]*)\}\s*from\s*['"][^'"]*fulfilment-contracts[^'"]*['"]/g)) {
                m[1].split(',').map(n => n.trim()).filter(Boolean).forEach(n => taken.add(n));
            }
        }
        expect([...taken].sort()).toEqual(['PICKUP_POINT_READER', 'PickupPointReader', 'PickupPointView', 'SELLER_CHANNEL_READER', 'SellerChannelReader']);
    });

    it('fulfilment-contracts imports only its own files, and neither plugin', () => {
        const files = walk(join(PLUGINS, 'fulfilment-contracts'));
        expect(files.length).toBeGreaterThan(0);
        const offenders = files.flatMap(f =>
            specifiers(f)
                .filter(s => !s.startsWith('./'))
                .map(s => `${rel(f)} imports ${s}`),
        );
        expect(offenders).toEqual([]);
    });

    it('fulfilment-dispatch does not import seller-marketplace or query seller-owned tables', () => {
        const files = sourceOf('fulfilment-dispatch');
        expect(files.length).toBeGreaterThan(0);
        const importOffenders = files.filter(f => specifiers(f).some(s => /seller-marketplace/.test(s))).map(rel);
        expect(importOffenders).toEqual([]);
        // Seller-owned tables, by table name.
        const sellerTables = readdirSync(join(PLUGINS, 'seller-marketplace/entities'))
            .flatMap(f => [...readFileSync(join(PLUGINS, 'seller-marketplace/entities', f), 'utf8').matchAll(/@Entity\(\s*['"]([^'"]+)['"]/g)].map(m => m[1]));
        expect(sellerTables.length).toBeGreaterThan(0);
        const tableOffenders = files.flatMap(f => {
            const src = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
            return sellerTables.filter(t => src.includes(t)).map(t => `${rel(f)} mentions ${t}`);
        });
        expect(tableOffenders).toEqual([]);
    });
});
