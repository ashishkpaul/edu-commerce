import { bootstrap } from '@vendure/core';
import { populate } from '@vendure/core/cli';

import { config } from './vendure-config';
import { initialData } from './initial-data';

/**
 * Populates the freshly-migrated database with initial data:
 * default channel + superadmin (bootstrap's InitializerService),
 * then zones/countries, tax rates, payment/shipping methods.
 *
 * Usage (after `npx vendure migrate -r` on a fresh DB):
 *   npx ts-node --transpile-only src/populate.ts
 *
 * Only runs cleanly on an empty database.
 */

populate(() => bootstrap(config), initialData)
    .then(app => app.close())
    .then(() => {
        console.log('Populated successfully');
        process.exit(0);
    })
    .catch((err: unknown) => {
        console.error(err);
        process.exit(1);
    });
