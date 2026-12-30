import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative } from 'path';

import { describe, expect, it } from 'vitest';

import * as publicApi from '../index';

/**
 * PR B test-boundary and export checks (plan section 3.2 and 3.3 item 6). Offline source scans plus one import
 * of the plugin's public barrel.
 */
const SRC = join(__dirname, '../../..');

function walk(dir: string): string[] {
    return readdirSync(dir).flatMap(name => {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) return name === 'node_modules' ? [] : walk(p);
        return /\.(ts|tsx)$/.test(name) ? [p] : [];
    });
}
const withoutComments = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const isTestCode = (f: string) => /(^|\/)(test|test-harness)\//.test(relative(SRC, f)) || /\.(spec|e2e\.spec)\.tsx?$/.test(f);

describe('dispatch test lane stays out of production code', () => {
    it('no production source imports src/test-harness', () => {
        const offenders = walk(SRC)
            .filter(f => !isTestCode(f))
            .filter(f => /(?:from|import|require)\s*\(?\s*['"][^'"]*test-harness[^'"]*['"]/.test(withoutComments(readFileSync(f, 'utf8'))))
            .map(f => relative(SRC, f));
        expect(offenders).toEqual([]);
    });

    it('vendure-config.ts does not register the test plugin or assign a dispatch status', () => {
        const config = withoutComments(readFileSync(join(SRC, 'vendure-config.ts'), 'utf8'));
        expect(config).not.toMatch(/dispatch-test-lane|DispatchTestLane|test-harness/i);
        expect(config).not.toMatch(/dispatchStatus/);
    });

    it('FulfilmentDispatchPlugin.init has no test-gate option', () => {
        const types = withoutComments(readFileSync(join(SRC, 'plugins/fulfilment-dispatch/types.ts'), 'utf8'));
        expect(types).not.toMatch(/\btest\w*\??\s*:/i);
    });

    it('the test lane plugin is not exported from the plugin barrel', () => {
        const barrel = withoutComments(readFileSync(join(SRC, 'plugins/fulfilment-dispatch/index.ts'), 'utf8'));
        expect(barrel).not.toMatch(/test-lane|test-harness/i);
    });
});

describe('internal helpers are not part of the public API', () => {
    it('does not export the system worker context, the veto or the handler instance', () => {
        const keys = Object.keys(publicApi);
        for (const internal of ['createSystemWorkerContext', 'isSystemWorkerContext', 'evaluateProviderTransition', 'createLocalHubHandler']) {
            expect(keys, internal).not.toContain(internal);
        }
        expect(keys).toEqual(expect.arrayContaining(['FulfilmentDispatchPlugin', 'DispatchZoneConfig', 'LOCAL_HUB_HANDLER_CODE', 'DISPATCH_STATUSES', 'isKnownDispatchStatus']));
    });

    it('no resolver, controller or service in production code calls createSystemWorkerContext (only the worker will, in PR C)', () => {
        const offenders = walk(SRC)
            .filter(f => !isTestCode(f) && !/fulfilment-dispatch\/worker-context\.ts$/.test(f))
            .filter(f => /createSystemWorkerContext/.test(withoutComments(readFileSync(f, 'utf8'))))
            .map(f => relative(SRC, f));
        expect(offenders).toEqual([]);
    });
});
