import { Asset, PluginCommonModule, Type, VendurePlugin } from '@vendure/core';

import { CUSTOMER_AVATAR_PLUGIN_OPTIONS } from './constants';
import { shopApiExtensions } from './api/api-extensions';
import { CustomerAvatarResolver } from './api/customer-avatar.resolver';
import { PluginInitOptions } from './types';

/**
 * This plugin adds the ability for customers to set an avatar image.
 *
 * ⚠️ Designed for the **customer-facing storefront flow**, not the Admin Dashboard.
 *
 * The `setCustomerAvatar` Shop API mutation lets an authenticated customer upload
 * an image file and have it stored as their avatar. Internally it creates a new
 * `Asset` via `assetService.create()` and saves the asset ID on the customer's
 * `avatar` custom field (a `relation` to `Asset`).
 *
 * Admin Dashboard note:
 *   Because `avatar` is a `relation` custom field, the Dashboard renders a
 *   relation selector (searchable dropdown of existing Asset IDs), not a file
 *   upload button. Administrators must first upload the image via the Assets
 *   section, then select it on the customer form. A direct in-form upload would
 *   require a custom Dashboard UI extension.
 *
 * @category Plugin
 */
@VendurePlugin({
    imports: [PluginCommonModule],
    providers: [{ provide: CUSTOMER_AVATAR_PLUGIN_OPTIONS, useFactory: () => CustomerAvatarPlugin.options }],
    shopApiExtensions: {
        resolvers: [CustomerAvatarResolver],
        schema: shopApiExtensions,
    },
    configuration: config => {
        config.customFields.Customer.push({
            name: 'avatar',
            type: 'relation',
            entity: Asset,
            nullable: true,
        });
        return config;
    },
    compatibility: '>=3.0.0',
})
export class CustomerAvatarPlugin {
    /** @internal */
    static options: PluginInitOptions;

    static init(options: PluginInitOptions): Type<CustomerAvatarPlugin> {
        this.options = options;
        return CustomerAvatarPlugin;
    }
}
