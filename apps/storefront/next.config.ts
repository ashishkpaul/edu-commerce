import {NextConfig} from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

const withNextIntl = createNextIntlPlugin('./src/site/i18n/request.ts');

const nextConfig: NextConfig = {
    // No `output: 'standalone'`: the storefront runs on one host with `next start` (see the RUNBOOK).
    // Standalone output makes `next start` warn and needs its own launcher; add it back only
    // when the storefront is packaged in a container.
    cacheComponents: true,
    // Allow the storefront's public tunnel hostname to reach Next.js dev
    // resources (HMR). Without this, the browser console shows a blocked
    // cross-origin warning and hot reload doesn't work via the tunnel.
    allowedDevOrigins: ['storefront.saa9vi.com'],
    images: {
        // Only allow local IP image fetches in non-production environments
        dangerouslyAllowLocalIP: process.env.NODE_ENV !== 'production',
        remotePatterns: [
            {
                hostname: 'core.saa9vi.com',
            },
            {
                hostname: 'api.saa9vi.com',
            },
            {
                hostname: 'storefront.saa9vi.com',
            },
            ...(process.env.NEXT_PUBLIC_ASSET_HOST
                ? [{ hostname: process.env.NEXT_PUBLIC_ASSET_HOST }]
                : []),
            {
                hostname: 'readonlydemo.vendure.io',
            },
            {
                hostname: 'demo.vendure.io',
            },
            {
                hostname: 'localhost',
            },
            {
                hostname: '127.0.0.1',
            },
        ],
    },
    async headers() {
        return [
            {
                source: '/(.*)',
                headers: [
                    { key: 'X-Content-Type-Options', value: 'nosniff' },
                    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
                    { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
                ],
            },
        ];
    },
    async rewrites() {
        const vendurePort = process.env.VENDURE_INTERNAL_PORT || '3002';
        const vendureOrigin = `http://127.0.0.1:${vendurePort}`;
        return [
            {source: '/shop-api', destination: `${vendureOrigin}/shop-api`},
            {source: '/shop-api/:path*', destination: `${vendureOrigin}/shop-api/:path*`},
            {source: '/admin-api', destination: `${vendureOrigin}/admin-api`},
            {source: '/admin-api/:path*', destination: `${vendureOrigin}/admin-api/:path*`},
            {source: '/dashboard', destination: `${vendureOrigin}/dashboard`},
            {source: '/dashboard/:path*', destination: `${vendureOrigin}/dashboard/:path*`},
            {source: '/assets/:path*', destination: `${vendureOrigin}/assets/:path*`},
            {source: '/mailbox', destination: `${vendureOrigin}/mailbox`},
            {source: '/mailbox/:path*', destination: `${vendureOrigin}/mailbox/:path*`},
            {source: '/graphiql/:path*', destination: `${vendureOrigin}/graphiql/:path*`},
            {source: '/health', destination: `${vendureOrigin}/health`},
        ];
    },
};

export default withNextIntl(nextConfig);
