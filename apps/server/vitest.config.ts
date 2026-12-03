import { defineConfig } from 'vitest/config';

export default defineConfig({
    test: {
        include: [
            'src/plugins/seller-marketplace/test/**/*.spec.ts',
            'src/plugins/seller-marketplace/test/**/*.integration.spec.ts',
        ],
        restoreMocks: true,
    },
});
