import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Map-validity spec for the local review-context script (docs/implementation/REVIEW-CONTEXT-SCRIPT-PLAN.md, stage S2-1).
 * Offline and read-only: it reads the map, its schema and the repository's own files. It is what keeps the hand-kept
 * map honest: a glob that matches nothing, a record or decision that does not exist, a section AGENTS.md no longer
 * has, a Vendure source hint that is not installed, or a gate line that no listed record contains all fail here.
 * The map is review context, not proof of compliance.
 */

const REPO_ROOT = resolve(__dirname, '../../../../..');
const MAP_FILE = join(REPO_ROOT, 'docs/governance/review-context-map.json');
const SCHEMA_FILE = join(REPO_ROOT, 'docs/governance/review-context-map.schema.json');
const REGISTER_FILE = join(REPO_ROOT, 'docs/governance/DECISION-REGISTER.md');
const AGENTS_FILE = join(REPO_ROOT, 'AGENTS.md');

const SKIP_DIRS = new Set(['node_modules', '.git', '.next', 'dist', 'coverage', '.turbo']);
const AREA_KEYS = ['area', 'paths', 'records', 'agentsSections', 'tests', 'vendureSource', 'gated'];

function listFiles(dir: string, base = ''): string[] {
    const out: string[] = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) {
            if (!SKIP_DIRS.has(entry.name)) out.push(...listFiles(join(dir, entry.name), `${base}${entry.name}/`));
        } else {
            out.push(`${base}${entry.name}`);
        }
    }
    return out;
}

export function globToRegExp(glob: string): RegExp {
    let re = '';
    for (let i = 0; i < glob.length; i++) {
        const c = glob[i];
        if (c === '*' && glob[i + 1] === '*') {
            if (glob[i + 2] === '/') {
                re += '(?:.*/)?';
                i += 2;
            } else {
                re += '.*';
                i += 1;
            }
        } else if (c === '*') {
            re += '[^/]*';
        } else if (c === '?') {
            re += '[^/]';
        } else {
            re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
        }
    }
    return new RegExp(`^${re}$`);
}

/** Markup and typography that do not change what a line says. */
export function normalise(text: string): string {
    return text.replace(/[*`]/g, '').replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, ' ').toLowerCase();
}

interface Context {
    files: string[];
    registerRows: Map<string, string>;
    agentsHeadings: Set<string>;
    exists: (repoRelative: string) => boolean;
    read: (repoRelative: string) => string;
    nodeModulesHas: (relative: string) => boolean;
}

function realContext(): Context {
    const files = listFiles(REPO_ROOT);
    const registerRows = new Map<string, string>();
    for (const line of readFileSync(REGISTER_FILE, 'utf8').split('\n')) {
        const m = /^\|\s*(DEC-\d+)\s*\|/.exec(line);
        if (m) registerRows.set(m[1], line);
    }
    const agentsHeadings = new Set(
        readFileSync(AGENTS_FILE, 'utf8')
            .split('\n')
            .filter(l => l.startsWith('## '))
            .map(l => l.slice(3).trim()),
    );
    return {
        files,
        registerRows,
        agentsHeadings,
        exists: p => existsSync(join(REPO_ROOT, p)) && statSync(join(REPO_ROOT, p)).isFile(),
        read: p => readFileSync(join(REPO_ROOT, p), 'utf8'),
        nodeModulesHas: p => existsSync(join(REPO_ROOT, 'node_modules', p)) || existsSync(join(REPO_ROOT, 'apps/server/node_modules', p)),
    };
}

function isStringArray(v: unknown): v is string[] {
    return Array.isArray(v) && v.every(x => typeof x === 'string' && x.length > 0);
}

/** Returns a list of problems; an empty list means the map is valid. */
export function validateMap(map: any, ctx: Context): string[] {
    const problems: string[] = [];
    if (typeof map !== 'object' || map === null) return ['map is not an object'];
    for (const key of Object.keys(map)) {
        if (!['$schema', 'version', 'note', 'areas'].includes(key)) problems.push(`unknown top-level key "${key}"`);
    }
    if (map.version !== 1) problems.push('version must be 1');
    if (!Array.isArray(map.areas) || map.areas.length === 0) return [...problems, 'areas must be a non-empty array'];

    const names = new Set<string>();
    for (const [i, area] of map.areas.entries()) {
        const label = `areas[${i}] (${area?.area ?? '?'})`;
        if (typeof area !== 'object' || area === null) {
            problems.push(`${label}: not an object`);
            continue;
        }
        for (const key of Object.keys(area)) if (!AREA_KEYS.includes(key)) problems.push(`${label}: unknown key "${key}"`);
        for (const key of AREA_KEYS) if (!(key in area)) problems.push(`${label}: missing "${key}"`);
        if (typeof area.area !== 'string' || !area.area) problems.push(`${label}: area must be a non-empty string`);
        else if (names.has(area.area)) problems.push(`${label}: duplicate area name`);
        else names.add(area.area);

        for (const key of ['paths', 'records', 'agentsSections', 'tests', 'vendureSource'] as const) {
            if (key in area && !isStringArray(area[key])) problems.push(`${label}: "${key}" must be an array of non-empty strings`);
        }
        if (!(area.gated === null || (typeof area.gated === 'string' && area.gated.length > 0))) {
            problems.push(`${label}: "gated" must be a non-empty string or null`);
        }
        if (!isStringArray(area.paths) || area.paths.length === 0) {
            problems.push(`${label}: "paths" must not be empty`);
            continue;
        }

        const globs = [...area.paths, ...(isStringArray(area.tests) ? area.tests : [])];
        for (const g of globs) {
            if (g.startsWith('/') || g.split('/').includes('..')) problems.push(`${label}: glob "${g}" must be repository-relative without ".."`);
            else if (!ctx.files.some(f => globToRegExp(g).test(f))) problems.push(`${label}: glob "${g}" matches no file`);
        }

        const recordTexts: string[] = [];
        for (const rec of isStringArray(area.records) ? area.records : []) {
            if (/^DEC-\d+$/.test(rec)) {
                const row = ctx.registerRows.get(rec);
                if (row) recordTexts.push(row);
                else problems.push(`${label}: decision ${rec} has no row in DECISION-REGISTER.md`);
            } else if (rec.startsWith('/') || rec.split('/').includes('..')) {
                problems.push(`${label}: record "${rec}" must be repository-relative without ".."`);
            } else if (ctx.exists(rec)) {
                recordTexts.push(ctx.read(rec));
            } else {
                problems.push(`${label}: record file "${rec}" does not exist`);
            }
        }
        for (const section of isStringArray(area.agentsSections) ? area.agentsSections : []) {
            if (!ctx.agentsHeadings.has(section)) problems.push(`${label}: AGENTS.md has no "## ${section}" heading`);
        }
        for (const src of isStringArray(area.vendureSource) ? area.vendureSource : []) {
            if (src.startsWith('/') || src.split('/').includes('..')) problems.push(`${label}: vendureSource "${src}" must be relative without ".."`);
            else if (!ctx.nodeModulesHas(src)) problems.push(`${label}: vendureSource "${src}" is not installed`);
        }
        if (typeof area.gated === 'string' && area.gated) {
            const needle = normalise(area.gated);
            if (!recordTexts.some(t => normalise(t).includes(needle))) problems.push(`${label}: gated line is not found in any listed record`);
        }
    }
    return problems;
}

const ctx = realContext();
const map = JSON.parse(readFileSync(MAP_FILE, 'utf8'));
const clone = () => JSON.parse(JSON.stringify(map));

describe('review-context map (S2-1)', () => {
    it('the map and its schema are valid JSON, and the schema requires what the checks enforce', () => {
        const schema = JSON.parse(readFileSync(SCHEMA_FILE, 'utf8'));
        expect(schema.required).toEqual(['version', 'areas']);
        expect(schema.properties.areas.items.required).toEqual(AREA_KEYS);
        expect(schema.additionalProperties).toBe(false);
        expect(schema.properties.areas.items.additionalProperties).toBe(false);
    });

    it('the committed map is valid against the repository', () => {
        expect(validateMap(map, ctx)).toEqual([]);
    });

    it('the map names no secret-shaped or absolute location (it is governance metadata, safe to print)', () => {
        const text = readFileSync(MAP_FILE, 'utf8');
        expect(text).not.toMatch(/(secret|password|token)\s*[:=]\s*\S{8,}/i);
        expect(text).not.toMatch(/"\/(home|root|mnt|tmp)\//);
    });

    describe('the spec itself fails for the faults it claims to catch', () => {
        const mutate = (fn: (m: any) => void) => {
            const m = clone();
            fn(m);
            return validateMap(m, ctx).join('\n');
        };
        it('a path glob that matches no file', () => expect(mutate(m => (m.areas[0].paths = ['apps/nothing-here/**']))).toMatch(/matches no file/));
        it('a test glob that matches no file', () => expect(mutate(m => m.areas[0].tests.push('apps/server/src/**/zz-no-such.spec.ts'))).toMatch(/matches no file/));
        it('a record file that does not exist', () => expect(mutate(m => m.areas[0].records.push('docs/adr/ADR-999-none.md'))).toMatch(/does not exist/));
        it('a decision id that is not in the register', () => expect(mutate(m => m.areas[0].records.push('DEC-999'))).toMatch(/DEC-999 has no row/));
        it('an AGENTS.md section that does not exist', () => expect(mutate(m => m.areas[0].agentsSections.push('No such section'))).toMatch(/no "## No such section"/));
        it('a Vendure source hint that is not installed', () => expect(mutate(m => m.areas[0].vendureSource.push('@vendure/core/dist/no-such-file.js'))).toMatch(/not installed/));
        it('a gate line that no listed record contains', () => expect(mutate(m => (m.areas[0].gated = 'an invented gate'))).toMatch(/not found in any listed record/));
        it('an unknown key, a missing key, a duplicate area and an empty paths list', () => {
            expect(mutate(m => (m.areas[0].extra = 1))).toMatch(/unknown key "extra"/);
            expect(mutate(m => delete m.areas[0].gated)).toMatch(/missing "gated"/);
            expect(mutate(m => (m.areas[1].area = m.areas[0].area))).toMatch(/duplicate area name/);
            expect(mutate(m => (m.areas[0].paths = []))).toMatch(/"paths" must not be empty/);
        });
        it('a parent-directory or absolute path', () => {
            expect(mutate(m => m.areas[0].paths.push('../outside/**'))).toMatch(/without "\.\."/);
            expect(mutate(m => m.areas[0].records.push('/etc/passwd'))).toMatch(/repository-relative/);
        });
    });

    describe('glob matching', () => {
        it('** crosses directories, * does not, ? is one character', () => {
            expect(globToRegExp('a/**').test('a/b/c.ts')).toBe(true);
            expect(globToRegExp('a/**/c.ts').test('a/c.ts')).toBe(true);
            expect(globToRegExp('a/*/c.ts').test('a/b/x/c.ts')).toBe(false);
            expect(globToRegExp('a/?.ts').test('a/b.ts')).toBe(true);
            expect(globToRegExp('a/b.ts').test('a/bxts')).toBe(false);
        });
    });
});
