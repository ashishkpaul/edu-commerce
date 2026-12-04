import 'dotenv/config';
import { vendureDashboardPlugin } from '@vendure/dashboard/vite';
import { join, resolve } from 'path';
import { pathToFileURL } from 'url';
import { defineConfig } from 'vite';

// Hosts the Vite dashboard dev server is allowed to serve. Includes localhost
// for local development plus any origins configured via CORS_ORIGINS so the
// dashboard can be reached via a custom domain (e.g. behind a Cloudflare
// tunnel at https://core.saa9vi.com/dashboard/). Without this, Vite blocks
// non-localhost Host headers with: 'This host is not allowed.'
const defaultAllowedHosts = ['localhost', '127.0.0.1', '::1'];
const corsOrigins = process.env.CORS_ORIGINS
    ? process.env.CORS_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean)
    : [];
const publicHost = process.env.DASHBOARD_PUBLIC_HOST;
const allowedHosts = publicHost
    ? [...defaultAllowedHosts, ...corsOrigins, publicHost]
    : [...defaultAllowedHosts, ...corsOrigins];

export default defineConfig({
    base: '/dashboard',
    build: {
        outDir: join(__dirname, 'dist/dashboard'),
    },
    server: {
        allowedHosts,
        origin: publicHost ? `https://${publicHost}` : undefined,
        hmr: publicHost
            ? {
                  protocol: 'wss',
                  host: publicHost,
                  port: 443,
                  path: '/dashboard/__vite_hmr',
              }
            : undefined,
    },
    plugins: [
        vendureDashboardPlugin({
            // The vendureDashboardPlugin will scan your configuration in order
            // to find any plugins which have dashboard extensions, as well as
            // to introspect the GraphQL schema based on any API extensions
            // and custom fields that are configured.
            vendureConfigPath: pathToFileURL('./src/vendure-config.ts'),
            // Points to the location of your Vendure server.
            // In production, 'auto' lets the dashboard derive the API URL from the
            // server that serves it. When DASHBOARD_PUBLIC_HOST is set (e.g. behind
            // a Cloudflare tunnel), 'auto' lets the dashboard reach the backend via
            // the public hostname. In local development, we use explicit defaults.
            api: publicHost || process.env.NODE_ENV === 'production'
                ? { host: 'auto', port: 'auto' }
                : { host: 'http://localhost', port: 3000 },
            // When you start the Vite server, your Admin API schema will
            // be introspected and the types will be generated in this location.
            // These types can be used in your dashboard extensions to provide
            // type safety when writing queries and mutations.
            gqlOutputPath: './src/gql',
        }),
    ],
    resolve: {
        alias: {
            // This allows all plugins to reference a shared set of
            // GraphQL types.
            '@/gql': resolve(__dirname, './src/gql/graphql.ts'),
        },
    },
});
