import type { DashboardRouteDefinition } from '@/vdb/index.js';
import { ClockIcon, DoorOpenIcon, ServerIcon } from 'lucide-react';
import React from 'react';

import { BBB_NAV_SECTION_ID } from './navigation.js';
import { BbbFreeRoomsPage } from './pages/free-rooms/BbbFreeRoomsPage.js';
import { BbbMeetingsPage } from './pages/meetings/BbbMeetingsPage.js';
import { BbbServersPage } from './pages/servers/BbbServersPage.js';

// Every page here is for the marketplace operator. The server enforces the same permissions on each query, so
// hiding a menu item is only a convenience (AGENTS.md: permissions are enforced in resolvers).
export const bbbRoutes: DashboardRouteDefinition[] = [
    {
        path: '/bigbluebutton/free-rooms',
        component: () => <BbbFreeRoomsPage />,
        navMenuItem: {
            id: 'bbb-free-rooms',
            title: 'Free rooms',
            sectionId: BBB_NAV_SECTION_ID,
            icon: DoorOpenIcon,
            order: 10,
            requiresPermission: ['ReadBbbRooms'],
        },
    },
    {
        path: '/bigbluebutton/meetings',
        component: () => <BbbMeetingsPage />,
        navMenuItem: {
            id: 'bbb-meetings',
            title: 'Meetings',
            sectionId: BBB_NAV_SECTION_ID,
            icon: ClockIcon,
            order: 20,
            requiresPermission: ['ReadBbbRooms'],
        },
    },
    {
        path: '/bigbluebutton/servers',
        component: () => <BbbServersPage />,
        navMenuItem: {
            id: 'bbb-servers',
            title: 'Servers',
            sectionId: BBB_NAV_SECTION_ID,
            icon: ServerIcon,
            order: 30,
            requiresPermission: ['ReadBbbServers'],
        },
    },
];
