import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

/**
 * End-to-end tests that boot a real Vendure server (see src/test-harness).
 * Kept out of the default config so `npm test` stays fast and database-free.
 * swc is needed because NestJS dependency injection relies on emitted decorator metadata,
 * which esbuild (Vitest's default) does not produce.
 */
export default defineConfig({
    test: {
        include: ['src/**/test/e2e/**/*.e2e.spec.ts'],
        globalSetup: ['src/test-harness/global-setup.ts'],
        testTimeout: 120_000,
        hookTimeout: 240_000,
        // One server and one database per file, never in parallel: they share a port.
        fileParallelism: false,
        restoreMocks: true,
    },
    plugins: [
        swc.vite({
            jsc: {
                parser: { syntax: 'typescript', decorators: true },
                transform: { legacyDecorator: true, decoratorMetadata: true },
                target: 'es2021',
            },
        }),
    ],
});
