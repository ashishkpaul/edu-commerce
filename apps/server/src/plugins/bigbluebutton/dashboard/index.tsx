import { defineDashboardExtension } from '@/vdb/index.js';

import { bbbNavSections } from './navigation.js';
import { bbbRoutes } from './routes.js';

defineDashboardExtension({
    navSections: bbbNavSections,
    routes: bbbRoutes,
});
