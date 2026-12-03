import { defineConfig } from 'vitest/config';

export default defineConfig({
    test: {
        include: ['src/plugins/seller-marketplace/test/**/*.spec.ts'],
        restoreMocks: true,
    },
});
