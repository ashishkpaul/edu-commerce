import type { DashboardNavSectionDefinition } from '@/vdb/index.js';
import { StarIcon } from 'lucide-react';

export const REVIEWS_NAV_SECTION_ID = 'buyer-engagement-reviews';

export const reviewNavSections: DashboardNavSectionDefinition[] = [
    {
        id: REVIEWS_NAV_SECTION_ID,
        title: 'Reviews',
        icon: StarIcon,
        order: 360,
    },
];
