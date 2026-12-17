import {
    Permission,
    SettingsStoreFieldConfig,
    SettingsStoreScopes,
} from '@vendure/core';

import {
    DEFAULT_FREE_ROOM_DAILY_MINUTES,
    DEFAULT_FREE_ROOM_MONTHLY_BUDGET_MINUTES,
    MARKETPLACE_QUOTA_KEYS,
    MARKETPLACE_QUOTA_NAMESPACE,
} from '../../../contracts';
import { manageQuotaSettingsPermission } from '../permissions';

/** The free-room cap keys are shared with `BigBlueButtonPlugin` through `contracts`. */
export const QUOTA_SETTINGS_NAMESPACE = MARKETPLACE_QUOTA_NAMESPACE;

export const QUOTA_SETTING_KEYS = {
    freeRoomDailyMinutes: MARKETPLACE_QUOTA_KEYS.freeRoomDailyMinutes,
    freeRoomMonthlyBudgetMinutes: MARKETPLACE_QUOTA_KEYS.freeRoomMonthlyBudgetMinutes,
    maxBbbRoomsPerSeller: `${QUOTA_SETTINGS_NAMESPACE}.maxBbbRoomsPerSeller`,
    previewCapMinutes: `${QUOTA_SETTINGS_NAMESPACE}.previewCapMinutes`,
} as const;

export const DEFAULT_MARKETPLACE_QUOTAS = {
    freeRoomDailyMinutes: DEFAULT_FREE_ROOM_DAILY_MINUTES,
    freeRoomMonthlyBudgetMinutes: DEFAULT_FREE_ROOM_MONTHLY_BUDGET_MINUTES,
    maxBbbRoomsPerSeller: 1,
    previewCapMinutes: 15,
} as const;

function validatePositiveIntQuota(min: number, max: number, label: string) {
    return (value: unknown): string | void => {
        if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
            return `${label} must be an integer between ${min} and ${max}.`;
        }
    };
}

export const marketplaceQuotaSettingsFields: SettingsStoreFieldConfig[] = [
    {
        name: 'freeRoomDailyMinutes',
        scope: SettingsStoreScopes.channel,
        requiresPermission: {
            read: [manageQuotaSettingsPermission.Permission, Permission.Authenticated],
            write: manageQuotaSettingsPermission.Permission,
        },
        validate: validatePositiveIntQuota(0, 1440, 'Daily free room minutes'),
    },
    {
        name: 'freeRoomMonthlyBudgetMinutes',
        scope: SettingsStoreScopes.channel,
        requiresPermission: {
            read: [manageQuotaSettingsPermission.Permission, Permission.Authenticated],
            write: manageQuotaSettingsPermission.Permission,
        },
        validate: validatePositiveIntQuota(0, 44640, 'Monthly free room budget minutes'),
    },
    {
        name: 'maxBbbRoomsPerSeller',
        scope: SettingsStoreScopes.channel,
        requiresPermission: {
            read: [manageQuotaSettingsPermission.Permission, Permission.Authenticated],
            write: manageQuotaSettingsPermission.Permission,
        },
        validate: validatePositiveIntQuota(1, 50, 'Max BBB rooms per seller'),
    },
    {
        name: 'previewCapMinutes',
        scope: SettingsStoreScopes.channel,
        requiresPermission: {
            read: [manageQuotaSettingsPermission.Permission, Permission.Authenticated],
            write: manageQuotaSettingsPermission.Permission,
        },
        validate: validatePositiveIntQuota(1, 120, 'Preview cap minutes'),
    },
];
