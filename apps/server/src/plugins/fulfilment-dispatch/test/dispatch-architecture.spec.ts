import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative } from 'path';

import { describe, expect, it } from 'vitest';

import { missingDropCoordinateResolver } from '../drop-coordinate-resolver';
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

/**
 * PR C1 boundary checks: the provider client, signing helpers and contracts exist and are tested, but nothing
 * uses them yet. PR C2 wires them in and replaces the "inert" checks below with its own.
 */
describe('PR C1: provider client and signing are inert and clean', () => {
    const dispatchDir = join(SRC, 'plugins/fulfilment-dispatch');
    const productionFiles = () => walk(dispatchDir).filter(f => !isTestCode(f));
    const isProviderOrSigning = (f: string) => /fulfilment-dispatch\/(provider|signing)\//.test(f);

    it('the fake driver and test fixtures are never imported by production code', () => {
        const offenders = walk(SRC)
            .filter(f => !isTestCode(f))
            .filter(f => /(?:from|import|require)\s*\(?\s*['"][^'"]*(fake-driver-server|dispatch-fixtures)[^'"]*['"]/.test(withoutComments(readFileSync(f, 'utf8'))))
            .map(f => relative(SRC, f));
        expect(offenders).toEqual([]);
    });

    it('nothing outside provider/ and signing/ imports them (the plugin, handler, barrel and vendure-config are unchanged in behaviour)', () => {
        const importsThem = (src: string) => /(?:from|import|require)\s*\(?\s*['"][^'"]*\/(provider|signing)\/[^'"]*['"]/.test(src);
        const offenders = walk(SRC)
            .filter(f => !isTestCode(f) && !isProviderOrSigning(f))
            .filter(f => importsThem(withoutComments(readFileSync(f, 'utf8'))))
            .map(f => relative(SRC, f));
        expect(offenders).toEqual([]);
    });

    it('the plugin barrel does not export the provider, client or signing helpers', () => {
        const keys = Object.keys(publicApi);
        for (const internal of ['LocalHubProvider', 'signPayload', 'verifySignature', 'normaliseProviderBaseUrl', 'FakeDriverServer']) {
            expect(keys, internal).not.toContain(internal);
        }
    });

    it('no production file in fulfilment-dispatch reads process.env (AGENTS.md)', () => {
        const offenders = productionFiles()
            .filter(f => /process\.env/.test(withoutComments(readFileSync(f, 'utf8'))))
            .map(f => relative(SRC, f));
        expect(offenders).toEqual([]);
    });

    it('provider and signing code never log (no Logger or console), so secrets, URLs and bodies cannot reach a log', () => {
        const offenders = productionFiles()
            .filter(isProviderOrSigning)
            .filter(f => /\b(Logger|console)\b/.test(withoutComments(readFileSync(f, 'utf8'))))
            .map(f => relative(SRC, f));
        expect(offenders).toEqual([]);
        expect(productionFiles().filter(isProviderOrSigning).length).toBeGreaterThanOrEqual(4);
    });

    it('the provider and signing code import nothing from seller-marketplace, a database or Vendure', () => {
        const offenders = productionFiles()
            .filter(isProviderOrSigning)
            .flatMap(f => {
                const src = withoutComments(readFileSync(f, 'utf8'));
                return [...src.matchAll(/(?:from|import|require)\s*\(?\s*['"]([^'"]+)['"]/g)]
                    .map(m => m[1])
                    .filter(s => /seller-marketplace|@vendure|typeorm|pg$/.test(s))
                    .map(s => `${relative(SRC, f)} imports ${s}`);
            });
        expect(offenders).toEqual([]);
    });
});

/**
 * PR C2a boundary checks. The eligibility guard, the request rows and the cancel exclusion exist, but there is still
 * nothing that talks to a provider, queues a job, answers an API call, or can enrol a seller or enable a zone.
 */
describe('PR C2a: persistence and eligibility are inert, private and free of personal data', () => {
    const dispatchDir = join(SRC, 'plugins/fulfilment-dispatch');
    const productionFiles = () => walk(dispatchDir).filter(f => !isTestCode(f));
    const notProviderOrSigning = (f: string) => !/fulfilment-dispatch\/(provider|signing)\//.test(f);
    const src = (f: string) => withoutComments(readFileSync(f, 'utf8'));

    it('nothing in the plugin sends a request, queues a job, schedules a task or listens for events (that is PR C2b and later)', () => {
        const offenders = productionFiles()
            .filter(notProviderOrSigning)
            .filter(f => /\b(JobQueue|JobQueueService|SchedulerService|ScheduledTask|EventBus|fetch\(|XMLHttpRequest|axios|node:https?|from ['"]https?['"])/.test(src(f)))
            .map(f => relative(SRC, f));
        expect(offenders).toEqual([]);
    });

    it('the only GraphQL surface is the operator and seller Admin API in api/: no Shop API, controller or route', () => {
        const api = relative(SRC, join(dispatchDir, 'api'));
        const offenders = productionFiles()
            .filter(f => /@(Resolver|Controller|Mutation|Query|Get|Post)\b|\bgql`/.test(src(f)))
            .map(f => relative(SRC, f))
            .filter(f => !f.startsWith(api + '/'));
        expect(offenders).toEqual([]);
        expect(productionFiles().filter(f => /@Controller\b|shopApiExtensions/.test(src(f))).map(f => relative(SRC, f))).toEqual([]);
        // Every operation in the resolver file is permission-guarded in the resolver itself.
        const resolver = src(join(dispatchDir, 'api/dispatch-admin.resolver.ts'));
        const operations = (resolver.match(/@(Query|Mutation)\(\)/g) ?? []).length;
        expect(operations).toBe(10);
        expect((resolver.match(/@Allow\(/g) ?? []).length).toBe(operations);
    });

    it('vendure-config.ts registers the plugin with the switch off, no coordinate source and no environment variable', () => {
        const config = src(join(SRC, 'vendure-config.ts'));
        const init = config.match(/FulfilmentDispatchPlugin\.init\(([\s\S]*?)\)/);
        expect(init, 'FulfilmentDispatchPlugin.init must be registered').not.toBeNull();
        expect(init![1].replace(/\s+/g, '')).toBe('{enabled:false}');
        expect(config).not.toMatch(/dropCoordinateResolver|DISPATCH_/);
    });

    it('the production coordinate source is "none": every order fails closed until the owner chooses one', async () => {
        expect(await missingDropCoordinateResolver.resolve({}, {})).toBeNull();
        const service = src(join(dispatchDir, 'dispatch-eligibility.service.ts'));
        expect(service).toMatch(/dropCoordinateResolver \?\? missingDropCoordinateResolver/);
    });

    it('only the enrolment and zone services write enrolment, zone and audit rows, and only the request service and repository write request rows', () => {
        const resolverFile = /api\/dispatch-admin\.resolver\.ts$/;
        const writesVia = (entity: string, allowed: RegExp) =>
            productionFiles()
                .filter(f => !/entities\//.test(f) && !allowed.test(f))
                .filter(f => new RegExp(`\\b${entity}\\b`).test(src(f)))
                .filter(f => !/(^|\/)(index|fulfilment-dispatch\.plugin)\.ts$/.test(f))
                .map(f => relative(SRC, f));
        // The resolver file may READ these entities (lists, standing); it must not write anything.
        expect(writesVia('DispatchSellerEnrolment', /dispatch-(enrolment|eligibility)\.service\.ts$|api\/dispatch-admin\.resolver\.ts$/)).toEqual([]);
        expect(writesVia('DispatchAuditEntry', /dispatch-(enrolment|zone)\.service\.ts$|api\/dispatch-admin\.resolver\.ts$/)).toEqual([]);
        expect(writesVia('DispatchZoneConfig', /dispatch-(zone|eligibility)\.service\.ts$|api\/dispatch-admin\.resolver\.ts$|dispatch-zone-validation\.ts$/)).toEqual([]);
        expect(writesVia('DispatchRequest', /dispatch-request\.(service|repository)\.ts$/)).toEqual([]);
        const resolver = src(join(dispatchDir, 'api/dispatch-admin.resolver.ts'));
        expect(resolver).not.toMatch(/getRepository\([^)]*\)\s*\.(save|insert|update|upsert|delete|remove|softRemove)\(/);
        expect(resolver).not.toMatch(/createQueryBuilder\([^)]*\)\s*\.(insert|update|delete)/);
        expect(resolverFile.test('x/api/dispatch-admin.resolver.ts')).toBe(true);
        // The eligibility service reads enrolment and zones; it must not save anything.
        expect(src(join(dispatchDir, 'dispatch-eligibility.service.ts'))).not.toMatch(/\.(save|insert|update|delete|remove)\(/);
    });

    it('the enrolment service is used only by the Admin API resolvers, never by a handler or other production code', () => {
        const offenders = productionFiles()
            .filter(f => !/dispatch-enrolment\.service\.ts$|api\/dispatch-admin\.resolver\.ts$|(^|\/)(index|fulfilment-dispatch\.plugin)\.ts$/.test(f))
            .filter(f => /DispatchEnrolmentService/.test(src(f)))
            .map(f => relative(SRC, f));
        expect(offenders).toEqual([]);
    });

    it('the seller-Channel check uses the SELLER_CHANNEL_READER token, never an import of the seller plugin', () => {
        const service = src(join(dispatchDir, 'dispatch-zone.service.ts'));
        expect(service).toMatch(/SELLER_CHANNEL_READER/);
        expect(service).not.toMatch(/seller-marketplace/);
    });

    it('the request entity has no column for a name, phone, address or email', () => {
        const entity = src(join(dispatchDir, 'entities/dispatch-request.entity.ts'));
        const columns = [...entity.matchAll(/^\s{4}(\w+)[?!]?:\s/gm)].map(m => m[1]);
        expect(columns).toEqual(expect.arrayContaining(['dispatchRequestId', 'fulfillmentId', 'state']));
        expect(columns.filter(c => /name|phone|address|street|email|contact/i.test(c) && c !== 'zoneCode')).toEqual([]);
    });

    it('the guard, request, payload and handler code never log, so personal data cannot reach a log', () => {
        const offenders = productionFiles()
            .filter(f => /\b(Logger|console)\b/.test(src(f)))
            .map(f => relative(SRC, f));
        expect(offenders).toEqual([]);
    });

    it('the pickup point is found by token, never by importing the seller plugin', () => {
        const service = src(join(dispatchDir, 'dispatch-eligibility.service.ts'));
        expect(service).toMatch(/PICKUP_POINT_READER/);
        expect(service).not.toMatch(/seller-marketplace/);
    });

    // Checkout shipping and dispatch economics stay separate (ADR-018, ADR-024): dispatch may read which handler an
    // order's ShippingMethod uses, and nothing else about shipping, pricing or settlement.
    it('dispatch production code reads no price, total, rate, tax or payout, and never touches the shipping calculator, checker or a method write', () => {
        const forbidden =
            /\b(priceWithTax|price|listPrice|subTotal\w*|totalWithTax|shippingWithTax|discountedPrice\w*|taxRate|taxLines|ShippingCalculator|ShippingEligibilityChecker|ShippingLineAssignmentStrategy|rateCard|payout|subsid\w*|surcharge\w*|currencyCode)\b/i;
        const offenders = productionFiles()
            .filter(f => forbidden.test(src(f)))
            .map(f => relative(SRC, f));
        expect(offenders).toEqual([]);
        const writes = productionFiles()
            .filter(f => /ShippingMethodService|\.save\(\s*\w*[Ss]hipping|shippingMethod(Repo|Service)/.test(src(f)))
            .map(f => relative(SRC, f));
        expect(writes).toEqual([]);
    });

    it('the only shipping entities dispatch reads are ShippingLine and ShippingMethod, and only in the eligibility service', () => {
        const readers = productionFiles()
            .filter(f => /\b(ShippingLine|ShippingMethod)\b/.test(src(f)))
            .map(f => relative(SRC, f));
        expect(readers).toEqual([relative(SRC, join(dispatchDir, 'dispatch-eligibility.service.ts'))]);
        const service = src(join(dispatchDir, 'dispatch-eligibility.service.ts'));
        expect(service).toMatch(/select:\s*\{\s*id:\s*true,\s*shippingMethodId:\s*true\s*\}/);
        expect(service).toMatch(/select:\s*\{\s*id:\s*true,\s*fulfillmentHandlerCode:\s*true\s*\}/);
        expect(service).not.toMatch(/\.(insert|update|save|delete|remove|softRemove)\(/);
    });
});
