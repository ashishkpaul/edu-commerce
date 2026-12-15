import { defineDashboardExtension } from '@/vdb/index.js';

import { reviewNavSections } from './navigation.js';
import { reviewRoutes } from './routes.js';

defineDashboardExtension({
    navSections: reviewNavSections,
    routes: reviewRoutes,
});
