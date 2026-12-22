import type { DashboardRouteDefinition } from '@/vdb/index.js';
import {
    AlertTriangleIcon,
    MessageSquareIcon,
    ShieldCheckIcon,
    SlidersHorizontalIcon,
    TagsIcon,
    WarehouseIcon,
} from 'lucide-react';
import React from 'react';

import { MARKETPLACE_NAV_SECTION_ID } from './navigation.js';
import { PickupProfilePage } from './pages/pickup-profile/PickupProfilePage.js';
import { PostpaidDisputesPage } from './pages/postpaid-disputes/PostpaidDisputesPage.js';
import { QuotaSettingsPage } from './pages/quota-settings/QuotaSettingsPage.js';
import { SellerCategoriesPage } from './pages/seller-categories/SellerCategoriesPage.js';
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
    {
        path: '/marketplace/quota-settings',
        component: () => <QuotaSettingsPage />,
        navMenuItem: {
            id: 'marketplace-quota-settings',
            title: 'Quota Settings',
            sectionId: MARKETPLACE_NAV_SECTION_ID,
            icon: SlidersHorizontalIcon,
            order: 40,
            requiresPermission: ['ManageQuotaSettings'],
        },
    },
    {
        path: '/marketplace/seller-categories',
        component: () => <SellerCategoriesPage />,
        navMenuItem: {
            id: 'marketplace-seller-categories',
            title: 'Seller Categories',
            sectionId: MARKETPLACE_NAV_SECTION_ID,
            icon: TagsIcon,
            order: 50,
            requiresPermission: ['ManageSellerCategories'],
        },
    },
    {
        path: '/marketplace/pickup-profile',
        component: () => <PickupProfilePage />,
        navMenuItem: {
            id: 'marketplace-pickup-profile',
            title: 'Pickup Profile',
            sectionId: MARKETPLACE_NAV_SECTION_ID,
            icon: WarehouseIcon,
            order: 15,
            // Sellers manage their own profile; platform operators (ManageSellerVerification) get the read-only view (DEC-097).
            requiresPermission: ['ManageSellerPickupProfile', 'ManageSellerVerification'],
        },
    },
];
