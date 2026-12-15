# buyer-engagement

A folder of two independent Vendure plugins for the buyer side of the marketplace (ADR-004, DEC-075).
They share no entity, service, option or constant, and neither imports the other (a unit test enforces it).

| Folder | Plugin | What it does | APIs |
|---|---|---|---|
| `favorites/` | `FavoritesPlugin` | A logged-in Customer's private Favorites, the wishlist. Not Channel-aware. | Shop only |
| `reviews/` | `ReviewsPlugin` | Reviews gated by completion evidence, moderation, replies, rating summary, Dashboard page. Channel-aware. | Shop and Admin |

Each plugin has the same layout: `<name>.plugin.ts`, `<name>.options.ts`, `constants.ts`, `api/`, `entities/`,
`services/`, `subscribers/`, `test/`. Register them separately in `vendure-config.ts`:

```ts
import { FavoritesPlugin } from './plugins/buyer-engagement/favorites';
import { ReviewsPlugin } from './plugins/buyer-engagement/reviews';

FavoritesPlugin.init({ maxFavoritesPerCustomer: 500 }),
ReviewsPlugin.init({ reportHideThreshold: 1 }),
```

Rules: a plugin here imports nothing from another custom plugin (`seller-marketplace`, `razorpay-commerce`) either.
Cross-plugin messages and permission names go through `src/contracts`.
