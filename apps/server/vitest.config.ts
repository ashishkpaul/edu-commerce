import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
    test: {
        include: [
            'src/plugins/seller-marketplace/test/**/*.spec.ts',
            'src/plugins/seller-marketplace/test/**/*.integration.spec.ts',
            'src/email/test/**/*.spec.ts',
            'src/test-harness/test/*.spec.ts',
            'src/infrastructure/test/**/*.spec.ts',
            'src/plugins/razorpay-commerce/test/**/*.spec.ts',
            'src/plugins/buyer-engagement/*/test/**/*.spec.ts',
            'src/plugins/bigbluebutton/test/**/*.spec.ts',
            'src/plugins/fulfilment-dispatch/test/**/*.spec.ts',
        ],
        // e2e specs need a throwaway PostgreSQL and run through vitest.e2e.config.ts (npm run test:e2e).
        exclude: [...configDefaults.exclude, '**/test/e2e/**'],
        restoreMocks: true,
    },
});
