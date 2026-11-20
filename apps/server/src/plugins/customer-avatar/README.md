# Customer Avatar Plugin

A Vendure plugin that allows authenticated customers to upload an avatar image and store it directly on their customer record.

## 📖 Overview

This plugin adds a `setCustomerAvatar(file: Upload!): Asset` mutation to the **Shop API**. When an authenticated customer uploads an image file, the plugin executes the following flow:

1. Creates a new `Asset` from the uploaded file (tagged with `avatar`).
2. Updates the current customer's `avatar` custom field with the new Asset ID.
3. Returns the created `Asset`.

The `avatar` custom field is a `relation` to the `Asset` entity on the `Customer` entity.

---

## ⚠️ Important: Storefront vs. Admin Dashboard

This plugin is explicitly designed for the **customer-facing storefront**.

Because `avatar` is configured as a `relation` custom field (`type: 'relation', entity: Asset`), the **Vendure Admin Dashboard** will render a standard relation selector (a searchable dropdown of existing Asset IDs). It will *not* show a file-upload button.

To assign an avatar via the Admin Dashboard:

1. Go to the **Assets** section and upload the image.
2. Navigate to the Customer detail page and select the newly uploaded asset from the dropdown.

*(If you require a direct upload button inside the Admin Dashboard, you must build a custom Dashboard UI extension).*

---

## 🚀 Installation & Setup

### 1. Register the Plugin

Add the plugin to your `vendure-config.ts`:

```ts
import { CustomerAvatarPlugin } from './plugins/customer-avatar/customer-avatar.plugin';

export const config: VendureConfig = {
    // ...
    plugins: [
        // ...
        CustomerAvatarPlugin.init({}), // No options required
    ],
};
```

### 2. Run the Migration

The plugin requires a new column (`avatarId`) in the `customer` table. The migration has already been generated, so you just need to run it:

```bash
npx vendure migrate -r
```

---

## 💻 API Usage

### GraphQL Mutation

```graphql
mutation SetCustomerAvatar($file: Upload!) {
    setCustomerAvatar(file: $file) {
        id
        fileName
        preview
    }
}
```

### Frontend Example (JavaScript/TypeScript)

Because this mutation requires a file upload, you must use `FormData` and ensure your GraphQL client is configured for multipart requests (e.g., using `graphql-upload` or a compatible client):

```typescript
const formData = new FormData();
formData.append('operations', JSON.stringify({
    query: `
        mutation SetCustomerAvatar($file: Upload!) {
            setCustomerAvatar(file: $file) { id preview }
        }
    `,
    variables: { file: null }
}));
formData.append('map', JSON.stringify({ "0": ["variables.file"] }));
formData.append('0', fileInput.files[0]);

// Send formData to your Shop API endpoint (/shop-api) with auth headers
```

---

## 📂 File Structure

```text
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

## 📋 Requirements

- Vendure `@vendure/core` v3.8.2+
- A running database with the `customerAvatar` migration applied.
