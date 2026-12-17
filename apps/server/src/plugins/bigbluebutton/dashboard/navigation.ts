import type { DashboardNavSectionDefinition } from '@/vdb/index.js';
import { VideoIcon } from 'lucide-react';

export const BBB_NAV_SECTION_ID = 'bigbluebutton';

export const bbbNavSections: DashboardNavSectionDefinition[] = [
    {
        id: BBB_NAV_SECTION_ID,
        title: 'BigBlueButton',
        icon: VideoIcon,
        order: 370,
    },
];
