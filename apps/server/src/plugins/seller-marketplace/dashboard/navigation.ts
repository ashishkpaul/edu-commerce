import type { DashboardNavSectionDefinition } from '@/vdb/index.js';
import { StoreIcon } from 'lucide-react';

export const MARKETPLACE_NAV_SECTION_ID = 'seller-marketplace';

export const marketplaceNavSections: DashboardNavSectionDefinition[] = [
    {
        id: MARKETPLACE_NAV_SECTION_ID,
        title: 'Marketplace',
        icon: StoreIcon,
        order: 350,
    },
];
