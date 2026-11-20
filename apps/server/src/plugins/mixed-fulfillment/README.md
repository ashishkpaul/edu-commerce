# Mixed Fulfillment Plugin

A Vendure plugin that enables selling both **physical goods** and **virtual services**
(BigBlueButton meetings, online courses, digital downloads) in a single marketplace channel.

## 📖 Overview

This plugin adds a unified fulfillment architecture to Vendure, allowing you to sell
mixed product types in one channel while delivering each type appropriately:

| Product Type | Fulfillment Method |
|--------------|-------------------|
| Physical goods | Standard shipment (admin adds tracking code via Dashboard) |
| Digital download | Generated download URL |
| BigBlueButton meeting | Generated meeting join URL |
| Online course | Generated course access URL |

## 🚀 Installation & Setup

### 1. Register the Plugin

Add `MixedFulfillmentPlugin` to your `vendure-config.ts`:

```ts
import { MixedFulfillmentPlugin } from './plugins/mixed-fulfillment/mixed-fulfillment.plugin';

export const config: VendureConfig = {
    // ...
    plugins: [
        // ...
        MixedFulfillmentPlugin.init({}),
    ],
};
```

### 2. Run the Migration

Adding custom fields requires a database migration:

```bash
npx vendure migrate -g mixedFulfillment
npx vendure migrate -r
```

## 📦 Features

### Custom Fields

| Entity | Field | Type | Purpose |
|--------|-------|------|---------|
| `ProductVariant` | `fulfillmentType` | string (select) | `physical`, `digital_download`, `meeting`, `course` |
| `Fulfillment` | `meetingUrl` | string (nullable) | BigBlueButton meeting join URL |
| `Fulfillment` | `courseAccessUrl` | string (nullable) | Online course access URL |
| `ShippingMethod` | `serviceFulfillmentOnly` | boolean | Marks method as service-only |

### Fulfillment Handler

`mixedFulfillmentHandler` (code: `mixed-goods-services`)

Inspects each order line's `fulfillmentType` and:
- **physical**: No async action (admin adds tracking code via Dashboard)
- **digital_download**: Generates a download URL (stub: `https://example.com/download/<id>`)
- **meeting**: Creates a BigBlueButton meeting (stub: `https://bbb.example.com/join/<id>`)
- **course**: Enrolls in a course (stub: `https://courses.example.com/enroll/<id>`)

Returns `meetingUrl` and/or `courseAccessUrl` on the Fulfillment entity.

### Shipping Eligibility Checker

`serviceShippingEligibilityChecker` (code: `service-shipping-eligibility`)

Restricts service-only shipping methods to orders containing at least one non-physical product.

## 🔌 Integration Points

The handler includes stub integrations that you should replace with your actual services:

| Stub | File | Replace with |
|------|------|--------------|
| `generateDownloadUrl` | `mixed-fulfillment.handler.ts` | Your digital delivery service (S3 presigned URL, etc.) |
| `createBigBlueButtonMeeting` | `mixed-fulfillment.handler.ts` | Your BigBlueButton API client |
| `enrollInCourse` | `mixed-fulfillment.handler.ts` | Your LMS/course platform API client |

## 🔧 Optional: Auto-Fulfill Services on Payment

To instantly deliver virtual services when payment is settled, register a custom
`OrderProcess` in `vendure-config.ts` under `config.orderOptions.process`:

```typescript
import { OrderProcess, OrderService } from '@vendure/core';

let orderService: OrderService;

export const autoServiceOrderProcess: OrderProcess<string> = {
    init(injector) {
        orderService = injector.get(OrderService);
    },
    async onTransitionEnd(fromState, toState, data) {
        if (
            fromState === 'ArrangingPayment' &&
            (toState === 'PaymentAuthorized' || toState === 'PaymentSettled')
        ) {
            const serviceLines = data.order.lines.filter(
                l => (l.productVariant.customFields as Record<string, unknown>).fulfillmentType !== 'physical'
            );
            if (serviceLines.length) {
                await orderService.createFulfillment(data.ctx, {
                    lines: serviceLines.map(l => ({
                        orderLineId: l.id,
                        quantity: l.quantity,
                    })),
                    handler: { code: 'mixed-goods-services', arguments: [] },
                });
            }
        }
    },
};
```

## 📂 File Structure

```text
src/plugins/mixed-fulfillment/
├── README.md
├── index.ts                          # Public API barrel
├── mixed-fulfillment.plugin.ts       # @VendurePlugin definition (custom fields + handler registration)
├── mixed-fulfillment.handler.ts      # FulfillmentHandler implementation
├── service-shipping-eligibility.ts   # ShippingEligibilityChecker
├── types.ts                          # Plugin options (none required)
└── constants.ts                      # Handler/checker codes
```

## 📋 Requirements

- Vendure `@vendure/core` v3.8.2+
- A running database with the `mixedFulfillment` migration applied