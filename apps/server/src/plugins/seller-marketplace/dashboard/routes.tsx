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
import { PlatformPickupProfileDetailPage } from './pages/pickup-profile/PlatformPickupProfileView.js';
import { PostpaidDisputeDetailPage } from './pages/postpaid-disputes/PostpaidDisputeDetailPage.js';
import { PostpaidDisputesPage } from './pages/postpaid-disputes/PostpaidDisputesPage.js';
import { QuotaSettingsPage } from './pages/quota-settings/QuotaSettingsPage.js';
import { SellerCategoriesPage } from './pages/seller-categories/SellerCategoriesPage.js';
import { SellerVerificationPage } from './pages/seller-verification/SellerVerificationPage.js';
import { ServiceEnquiriesPage } from './pages/service-enquiries/ServiceEnquiriesPage.js';
import { ServiceEnquiryDetailPage } from './pages/service-enquiries/ServiceEnquiryDetailPage.js';

export const marketplaceRoutes: DashboardRouteDefinition[] = [
    // Detail pages open from the list rows. They have no navigation entry of their own.
    {
        path: '/marketplace/enquiries/$id',
        loader: () => ({
            breadcrumb: [{ path: '/marketplace/enquiries', label: 'Service Enquiries' }, 'Enquiry'],
        }),
        component: route => <ServiceEnquiryDetailPage route={route} />,
    },
    {
        path: '/marketplace/pickup-profile/$sellerId',
        loader: () => ({
            breadcrumb: [{ path: '/marketplace/pickup-profile', label: 'Pickup Profile' }, 'Seller'],
        }),
        component: route => <PlatformPickupProfileDetailPage route={route} />,
    },
    {
        path: '/marketplace/postpaid-disputes/$id',
        loader: () => ({
            breadcrumb: [{ path: '/marketplace/postpaid-disputes', label: 'Postpaid Disputes' }, 'Dispute'],
        }),
        component: route => <PostpaidDisputeDetailPage route={route} />,
    },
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
        loader: () => ({ breadcrumb: [{ path: '/marketplace/enquiries', label: 'Service Enquiries' }] }),
        component: route => <ServiceEnquiriesPage route={route} />,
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
        loader: () => ({ breadcrumb: [{ path: '/marketplace/postpaid-disputes', label: 'Postpaid Disputes' }] }),
        component: route => <PostpaidDisputesPage route={route} />,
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
        loader: () => ({ breadcrumb: [{ path: '/marketplace/pickup-profile', label: 'Pickup Profile' }] }),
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
