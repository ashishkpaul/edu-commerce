import type { DashboardRouteDefinition } from '@/vdb/index.js';
import { MessageSquareQuoteIcon } from 'lucide-react';
import React from 'react';

import { REVIEWS_NAV_SECTION_ID } from './navigation.js';
import { ReviewsPage } from './pages/reviews/ReviewsPage.js';

export const reviewRoutes: DashboardRouteDefinition[] = [
    {
        path: '/reviews',
        component: () => <ReviewsPage />,
        navMenuItem: {
            id: 'reviews-moderation',
            title: 'Product Reviews',
            sectionId: REVIEWS_NAV_SECTION_ID,
            icon: MessageSquareQuoteIcon,
            order: 10,
            // Sellers see their own Channel's reviews, the operator sees all of them. The server enforces it.
            requiresPermission: ['ReadProductReviews'],
        },
    },
];
