import {
    Permission,
    SettingsStoreFieldConfig,
    SettingsStoreScopes,
} from '@vendure/core';

import { manageQuotaSettingsPermission } from '../permissions';

export const QUOTA_SETTINGS_NAMESPACE = 'marketplaceQuotas';

export const QUOTA_SETTING_KEYS = {
    freeRoomDailyMinutes: `${QUOTA_SETTINGS_NAMESPACE}.freeRoomDailyMinutes`,
    freeRoomMonthlyBudgetMinutes: `${QUOTA_SETTINGS_NAMESPACE}.freeRoomMonthlyBudgetMinutes`,
    maxBbbRoomsPerSeller: `${QUOTA_SETTINGS_NAMESPACE}.maxBbbRoomsPerSeller`,
    previewCapMinutes: `${QUOTA_SETTINGS_NAMESPACE}.previewCapMinutes`,
} as const;

export const DEFAULT_MARKETPLACE_QUOTAS = {
    freeRoomDailyMinutes: 45,
    freeRoomMonthlyBudgetMinutes: 600,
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
