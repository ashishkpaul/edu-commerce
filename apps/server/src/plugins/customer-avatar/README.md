# Customer Avatar Plugin

A Vendure plugin that lets authenticated customers upload an avatar image and have it
stored on their customer record.

## What it does

Adds a `setCustomerAvatar(file: Upload!): Asset` mutation to the **Shop API**. When an
authenticated customer uploads an image file, the plugin:

1. Creates a new `Asset` from the uploaded file (tagged `avatar`)
2. Stores the asset ID on the customer's `avatar` custom field
3. Returns the created `Asset`

The `avatar` custom field is a `relation` to the `Asset` entity on the `Customer` entity.

## Usage

Register the plugin in your `vendure-config.ts`:

```ts
import { CustomerAvatarPlugin } from './plugins/customer-avatar/customer-avatar.plugin';

export const config: VendureConfig = {
    // ...
    plugins: [
        // ...
        CustomerAvatarPlugin.init({}),
    ],
};
```

The plugin is configured with no options. Run the included migration to add the
`avatarId` column to the `customer` table:

```bash
npx vendure migrate -g customerAvatar   # generate (already done)
npx vendure migrate -r                  # run
```

## ⚠️ Designed for the customer-facing storefront flow

This plugin is built for the **customer-facing storefront**, not the Admin Dashboard.

Because `avatar` is a `relation` custom field (`type: 'relation', entity: Asset`), the
Admin Dashboard renders a **relation selector** (a searchable dropdown of existing Asset
IDs), not a file-upload button. Administrators must first upload an image via the
**Assets** section, then select it on the customer form. A direct in-form upload button
in the Dashboard would require a custom Dashboard UI extension.

## GraphQL

Shop API mutation:

```graphql
mutation SetCustomerAvatar($file: Upload!) {
    setCustomerAvatar(file: $file) {
        id
        fileName
        preview
    }
}
```

## File structure

```
src/plugins/customer-avatar/
├── README.md
├── index.ts                          # Public API barrel
├── customer-avatar.plugin.ts         # @VendurePlugin definition
├── types.ts                          # PluginInitOptions
├── constants.ts                      # DI symbol + loggerCtx
└── api/
    ├── api-extensions.ts             # shopApiExtensions schema (gql tag)
    └── customer-avatar.resolver.ts   # setCustomerAvatar resolver
```

## Requirements

- Vendure `@vendure/core` v3.8.2+
- A running database with the migration applied
