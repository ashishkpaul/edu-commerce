import type { DashboardRouteDefinition } from '@/vdb/index.js';
import {
    AlertTriangleIcon,
    MessageSquareIcon,
    ShieldCheckIcon,
} from 'lucide-react';
import React from 'react';

import { MARKETPLACE_NAV_SECTION_ID } from './navigation.js';
import { PostpaidDisputesPage } from './pages/postpaid-disputes/PostpaidDisputesPage.js';
import { SellerVerificationPage } from './pages/seller-verification/SellerVerificationPage.js';
import { ServiceEnquiriesPage } from './pages/service-enquiries/ServiceEnquiriesPage.js';

export const marketplaceRoutes: DashboardRouteDefinition[] = [
    {
        path: '/marketplace/verification',
        component: () => <SellerVerificationPage />,
        navMenuItem: {
            id: 'marketplace-verification',
            title: 'Verification & Readiness',
            sectionId: MARKETPLACE_NAV_SECTION_ID,
            icon: ShieldCheckIcon,
            order: 10,
            requiresPermission: ['Authenticated'],
        },
    },
    {
        path: '/marketplace/enquiries',
        component: () => <ServiceEnquiriesPage />,
        navMenuItem: {
            id: 'marketplace-enquiries',
            title: 'Service Enquiries',
            sectionId: MARKETPLACE_NAV_SECTION_ID,
            icon: MessageSquareIcon,
            order: 20,
            requiresPermission: ['ReadSellerEnquiries'],
        },
    },
    {
        path: '/marketplace/postpaid-disputes',
        component: () => <PostpaidDisputesPage />,
        navMenuItem: {
            id: 'marketplace-postpaid-disputes',
            title: 'Postpaid Disputes',
            sectionId: MARKETPLACE_NAV_SECTION_ID,
            icon: AlertTriangleIcon,
            order: 30,
            requiresPermission: ['ReviewPostpaidCompletionDisputes'],
        },
    },
];
