import { defineDashboardExtension } from '@/vdb/index.js';

import { marketplaceNavSections } from './navigation.js';
import { marketplaceRoutes } from './routes.js';

defineDashboardExtension({
    navSections: marketplaceNavSections,
    routes: marketplaceRoutes,
});
