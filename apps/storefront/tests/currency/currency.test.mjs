import assert from 'node:assert/strict';
import {readdir, readFile} from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';

const src = path.join(import.meta.dirname, '..', '..', 'src');

async function load() {
    const source = await readFile(path.join(src, 'features', 'currency', 'resolve-currency.ts'), 'utf8');
    const {outputText} = ts.transpileModule(source, {compilerOptions: {module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022}});
    return import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`);
}

const inr = {defaultCurrencyCode: 'INR', availableCurrencyCodes: ['INR']};
const inrAndUsd = {defaultCurrencyCode: 'INR', availableCurrencyCodes: ['INR', 'USD']};

test('INR channel without a currency cookie uses INR', async () => {
    const {resolveCurrencyCode} = await load();
    assert.equal(resolveCurrencyCode(inr, undefined), 'INR');
    assert.equal(resolveCurrencyCode(inr, null), 'INR');
    assert.equal(resolveCurrencyCode(inr, ''), 'INR');
});

test('INR channel with a valid INR cookie uses INR', async () => {
    const {resolveCurrencyCode} = await load();
    assert.equal(resolveCurrencyCode(inr, 'INR'), 'INR');
});

test('INR channel with a stale USD cookie ignores it and uses INR', async () => {
    const {resolveCurrencyCode} = await load();
    assert.equal(resolveCurrencyCode(inr, 'USD'), 'INR');
    assert.equal(resolveCurrencyCode(inr, 'not-a-currency'), 'INR');
});

test('a channel offering INR and USD honours a valid USD cookie and defaults to INR otherwise', async () => {
    const {resolveCurrencyCode} = await load();
    assert.equal(resolveCurrencyCode(inrAndUsd, 'USD'), 'USD');
    assert.equal(resolveCurrencyCode(inrAndUsd, undefined), 'INR');
    assert.equal(resolveCurrencyCode(inrAndUsd, 'EUR'), 'INR');
});

test('switching to a currency the channel does not offer is rejected', async () => {
    const {assertCurrencyAvailable} = await load();
    assert.throws(() => assertCurrencyAvailable(inr, 'USD'), /Invalid currency code/);
    assert.doesNotThrow(() => assertCurrencyAvailable(inrAndUsd, 'USD'));
});

async function sourceFiles(directory) {
    const files = [];
    for (const entry of await readdir(directory, {withFileTypes: true})) {
        const full = path.join(directory, entry.name);
        if (entry.isDirectory()) files.push(...(await sourceFiles(full)));
        else if (/\.(ts|tsx)$/.test(entry.name) && entry.name !== 'graphql-env.d.ts') files.push(full);
    }
    return files;
}

test('no source file hard-codes USD as a currency', async () => {
    const offenders = [];
    for (const file of await sourceFiles(src)) {
        if (/['"`]USD['"`]/.test(await readFile(file, 'utf8'))) offenders.push(path.relative(src, file));
    }
    assert.deepEqual(offenders, []);
});

test('prices, delivery and the active channel take their currency from the channel or the order', async () => {
    const price = await readFile(path.join(src, 'features', 'pricing', 'price.tsx'), 'utf8');
    assert.match(price, /currencyCode: string;/, 'Price must require its currency');
    assert.doesNotMatch(price, /currencyCode\?:/);
    const delivery = await readFile(path.join(src, 'features', 'checkout', 'routes', 'steps', 'delivery-step.tsx'), 'utf8');
    assert.match(delivery, /currency: order\.currencyCode/);
    const server = await readFile(path.join(src, 'features', 'currency', 'currency-server.ts'), 'utf8');
    assert.match(server, /resolveCurrencyCode\(channel, cookieValue\)/);
    const channel = await readFile(path.join(src, 'platform', 'vendure', 'channel.ts'), 'utf8');
    assert.doesNotMatch(channel, /return null/, 'a failed Channel lookup must throw, never return a fallback');
    assert.match(channel, /throw new Error\(/);
});
