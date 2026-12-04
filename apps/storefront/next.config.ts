import {NextConfig} from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

const withNextIntl = createNextIntlPlugin('./src/site/i18n/request.ts');

const nextConfig: NextConfig = {
    cacheComponents: true,
    // Allow the storefront's public tunnel hostname to reach Next.js dev
    // resources (HMR). Without this, the browser console shows a blocked
    // cross-origin warning and hot reload doesn't work via the tunnel.
    allowedDevOrigins: ['storefront.saa9vi.com'],
    images: {
        // This is necessary to display images from your local Vendure instance
        dangerouslyAllowLocalIP: true,
        remotePatterns: [
            {
                hostname: 'readonlydemo.vendure.io',
            },
            {
                hostname: 'demo.vendure.io'
            },
            {
                hostname: 'localhost'
            }
        ],
    }
};

export default withNextIntl(nextConfig);
