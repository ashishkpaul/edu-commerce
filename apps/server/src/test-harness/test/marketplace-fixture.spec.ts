import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { isEncodedId, internalId } from '../e2e-report';

const SRC = join(__dirname, '..', '..');

function walk(dir: string, out: string[] = []): string[] {
    for (const name of readdirSync(dir)) {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) walk(full, out);
        else if (full.endsWith('.ts')) out.push(full);
    }
    return out;
}
const rel = (f: string) => relative(SRC, f).split(sep).join('/');

describe('PR B test-only helpers stay test-only', () => {
    const all = walk(SRC);
    const isTestCode = (f: string) => rel(f).startsWith('test-harness/') || /\/test\//.test(rel(f));

    it('no application code imports the marketplace fixture, the readiness shortcut, or the e2e helpers', () => {
        const offenders = all
            .filter(f => !isTestCode(f))
            .filter(f => /marketplace-fixture|checkout-helpers|e2e-clients|e2e-report|event-recorder|isolation-helpers|stock-helpers|setPaymentReadiness|clearShippingConfiguration/.test(readFileSync(f, 'utf8')))
            .map(rel);
        expect(offenders).toEqual([]);
    });

    it('e2e specs reach the system only through the API (no direct database access)', () => {
        const specs = all.filter(f => /\/test\/e2e\/.*\.e2e\.spec\.ts$/.test(rel(f)));
        expect(specs.length).toBeGreaterThan(0);
        const forbidden = /from 'typeorm'|from 'pg'|TransactionalConnection|getRepository|rawConnection|\.query\(\s*`\s*(SELECT|INSERT|UPDATE|DELETE)/i;
        const offenders = specs.filter(f => forbidden.test(readFileSync(f, 'utf8'))).map(rel);
        expect(offenders).toEqual([]);
    });

    it('the readiness shortcut changes exactly one field and is declared in one place', () => {
        const fixture = readFileSync(join(SRC, 'test-harness', 'marketplace-fixture.ts'), 'utf8');
        expect(fixture.match(/export async function setPaymentReadiness/g)).toHaveLength(1);
        expect(fixture).toMatch(/testIntegrationVerified/);
    });
});

describe('e2e ID helpers', () => {
    const original = process.env.E2E_ID_STRATEGY;
    afterEach(() => {
        if (original === undefined) delete process.env.E2E_ID_STRATEGY;
        else process.env.E2E_ID_STRATEGY = original;
    });

    it('testing strategy: T_ prefixed IDs', () => {
        process.env.E2E_ID_STRATEGY = 'testing';
        expect(isEncodedId('T_12')).toBe(true);
        expect(isEncodedId('12')).toBe(false);
        expect(internalId('T_12')).toBe(12);
    });

    it('default strategy: plain numeric IDs', () => {
        process.env.E2E_ID_STRATEGY = 'default';
        expect(isEncodedId('12')).toBe(true);
        expect(isEncodedId('T_12')).toBe(false);
        expect(internalId('12')).toBe(12);
    });

    it('non-string values are never IDs', () => {
        expect(isEncodedId(12)).toBe(false);
        expect(isEncodedId(null)).toBe(false);
    });
});

describe('failure injector stays test-only', () => {
    it('no application code imports the failure injector', () => {
        const offenders = walk(SRC)
            .filter(f => !(rel(f).startsWith('test-harness/') || /\/test\//.test(rel(f))))
            .filter(f => /failure-injection/.test(readFileSync(f, 'utf8')))
            .map(rel);
        expect(offenders).toEqual([]);
    });
});

describe('Option A proof plugin stays test-only', () => {
    it('no application code imports the Option A proof plugin', () => {
        const offenders = walk(SRC)
            .filter(f => !(rel(f).startsWith('test-harness/') || /\/test\//.test(rel(f))))
            .filter(f => /option-a-proof/.test(readFileSync(f, 'utf8')))
            .map(rel);
        expect(offenders).toEqual([]);
    });
});

describe('Option A D3 policy plugin stays test-only', () => {
    it('no application code imports the D3 policy plugin', () => {
        const offenders = walk(SRC)
            .filter(f => !(rel(f).startsWith('test-harness/') || /\/test\//.test(rel(f))))
            .filter(f => /option-a-d3-policy/.test(readFileSync(f, 'utf8')))
            .map(rel);
        expect(offenders).toEqual([]);
    });
});
