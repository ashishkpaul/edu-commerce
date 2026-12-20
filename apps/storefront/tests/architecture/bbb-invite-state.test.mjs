import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';

const file = path.join(import.meta.dirname, '..', '..', 'src', 'features', 'bbb-join', 'invite-state.ts');

async function load() {
    const source = await readFile(file, 'utf8');
    const {outputText} = ts.transpileModule(source, {compilerOptions: {module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022}});
    return import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`);
}

test('join page states follow the server answer', async () => {
    const {stateFor} = await load();
    const opensAt = '2026-12-21T04:30:00.000Z';

    assert.deepEqual(stateFor({outcome: 'JOIN', reason: null}), {kind: 'join'});
    assert.deepEqual(stateFor({outcome: 'WAIT', reason: null}), {kind: 'wait'});
    assert.deepEqual(stateFor({outcome: 'DENY', reason: 'NOT_STARTED'}), {kind: 'wait'});
    assert.deepEqual(stateFor({outcome: 'DENY', reason: 'NOT_OPEN_YET', opensAt}), {kind: 'opens', opensAt});
    assert.deepEqual(stateFor({outcome: 'DENY', reason: 'CLOSED', opensAt: null}), {kind: 'closed'});
    assert.deepEqual(stateFor({outcome: 'DENY', reason: 'INVITE_INVALID'}), {kind: 'unavailable'});
    assert.deepEqual(stateFor({outcome: 'DENY', reason: 'NOT_AVAILABLE'}), {kind: 'unavailable'});
});

test('an opening time that is missing or not a date never shows an opening state', async () => {
    const {stateFor} = await load();
    assert.deepEqual(stateFor({outcome: 'DENY', reason: 'NOT_OPEN_YET', opensAt: null}), {kind: 'wait'});
    assert.deepEqual(stateFor({outcome: 'DENY', reason: 'NOT_OPEN_YET', opensAt: 'soon'}), {kind: 'wait'});
});
