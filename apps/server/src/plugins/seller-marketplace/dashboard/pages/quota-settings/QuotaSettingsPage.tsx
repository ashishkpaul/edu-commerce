import {
    Button,
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
    Input,
    Page,
    PageActionBar,
    PageBlock,
    PageLayout,
    PageTitle,
    api,
    usePermissions,
} from '@/vdb/index.js';
import React, { useCallback, useEffect, useState } from 'react';
import { ActiveChannelBound } from '../../channel-binding.js';

import {
    MARKETPLACE_QUOTA_SETTINGS_QUERY,
    UPDATE_MARKETPLACE_QUOTA_SETTINGS_MUTATION,
} from '../../gql/operations.js';

interface QuotaSettingsData {
    channelId: string;
    freeRoomDailyMinutes: number;
    freeRoomMonthlyBudgetMinutes: number;
    maxBbbRoomsPerSeller: number;
    previewCapMinutes: number;
}

/** Starts over when the Dashboard's active Channel changes, without a browser reload. */
export function QuotaSettingsPage() {
    return (
        <ActiveChannelBound>
            <QuotaSettingsPageContent />
        </ActiveChannelBound>
    );
}

function QuotaSettingsPageContent() {
    const { hasPermissions } = usePermissions();
    const canWriteQuotas = hasPermissions(['ManageQuotaSettings']);

    const [channelIdOverride, setChannelIdOverride] = useState('');
    const [settings, setSettings] = useState<QuotaSettingsData>({
        channelId: '1',
        freeRoomDailyMinutes: 45,
        freeRoomMonthlyBudgetMinutes: 600,
        maxBbbRoomsPerSeller: 1,
        previewCapMinutes: 15,
    });
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [errorMessage, setErrorMessage] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);

    const loadSettings = useCallback(async () => {
        setLoading(true);
        setErrorMessage(null);
        try {
            const res = await api.query<{ marketplaceQuotaSettings: QuotaSettingsData }>(
                MARKETPLACE_QUOTA_SETTINGS_QUERY,
                channelIdOverride.trim() ? { channelId: channelIdOverride.trim() } : {},
            );
            if (res.marketplaceQuotaSettings) {
                setSettings(res.marketplaceQuotaSettings);
            }
        } catch (err) {
            setErrorMessage(err instanceof Error ? err.message : 'Unable to load quota settings.');
        } finally {
            setLoading(false);
        }
    }, [channelIdOverride]);

    useEffect(() => {
        void loadSettings();
    }, [loadSettings]);

    const handleSave = async () => {
        setSaving(true);
        setErrorMessage(null);
        setNotice(null);
        try {
            const res = await api.mutate<{
                updateMarketplaceQuotaSettings: QuotaSettingsData;
            }>(UPDATE_MARKETPLACE_QUOTA_SETTINGS_MUTATION, {
                input: {
                    channelId: channelIdOverride.trim() || settings.channelId,
                    freeRoomDailyMinutes: Number(settings.freeRoomDailyMinutes),
                    freeRoomMonthlyBudgetMinutes: Number(settings.freeRoomMonthlyBudgetMinutes),
                    maxBbbRoomsPerSeller: Number(settings.maxBbbRoomsPerSeller),
                    previewCapMinutes: Number(settings.previewCapMinutes),
                },
            });
            setSettings(res.updateMarketplaceQuotaSettings);
            setNotice('Runtime quota settings saved and audited.');
        } catch (err) {
            setErrorMessage(err instanceof Error ? err.message : 'Unable to save quota settings.');
        } finally {
            setSaving(false);
        }
    };

    return (
        <Page pageId="seller-marketplace-quotas">
            <PageTitle>Marketplace BBB Quota Settings</PageTitle>
            <PageActionBar>
                <Button variant="outline" onClick={() => void loadSettings()} disabled={loading}>
                    Refresh
                </Button>
                {canWriteQuotas && (
                    <Button onClick={() => void handleSave()} disabled={saving || loading}>
                        Save Changes
                    </Button>
                )}
            </PageActionBar>
            <PageLayout>
                <PageBlock column="main" blockId="marketplace-quota-settings-form" layout="bare">
                    <div className="space-y-4">
                        {errorMessage && (
                            <div className="rounded-md border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
                                {errorMessage}
                            </div>
                        )}
                        {notice && (
                            <div className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-700 dark:text-emerald-300">
                                {notice}
                            </div>
                        )}
                        <Card>
                            <CardHeader>
                                <CardTitle>Runtime Free Room & Preview Quotas</CardTitle>
                                <CardDescription>
                                    Channel-scoped quota limits stored in Vendure SettingsStore. Changes apply immediately without server restart.
                                </CardDescription>
                            </CardHeader>
                            <CardContent className="grid gap-4 sm:grid-cols-2">
                                <div className="space-y-1 sm:col-span-2">
                                    <label className="text-xs font-medium text-muted-foreground">
                                        Target Channel ID (optional — defaults to active/default Channel)
                                    </label>
                                    <Input
                                        placeholder="e.g. 1 (Default Channel) or Seller Channel ID"
                                        value={channelIdOverride}
                                        onChange={e => setChannelIdOverride(e.target.value)}
                                        disabled={!canWriteQuotas}
                                    />
                                </div>
                                <div className="space-y-1">
                                    <label className="text-xs font-medium text-muted-foreground">
                                        Free Room Daily Minutes (0–1440)
                                    </label>
                                    <Input
                                        type="number"
                                        value={settings.freeRoomDailyMinutes}
                                        onChange={e =>
                                            setSettings(prev => ({
                                                ...prev,
                                                freeRoomDailyMinutes: Number(e.target.value),
                                            }))
                                        }
                                        disabled={!canWriteQuotas}
                                    />
                                </div>
                                <div className="space-y-1">
                                    <label className="text-xs font-medium text-muted-foreground">
                                        Free Room Monthly Budget Minutes (0–44640)
                                    </label>
                                    <Input
                                        type="number"
                                        value={settings.freeRoomMonthlyBudgetMinutes}
                                        onChange={e =>
                                            setSettings(prev => ({
                                                ...prev,
                                                freeRoomMonthlyBudgetMinutes: Number(e.target.value),
                                            }))
                                        }
                                        disabled={!canWriteQuotas}
                                    />
                                </div>
                                <div className="space-y-1">
                                    <label className="text-xs font-medium text-muted-foreground">
                                        Max BBB Rooms Per Seller (1–50)
                                    </label>
                                    <Input
                                        type="number"
                                        value={settings.maxBbbRoomsPerSeller}
                                        onChange={e =>
                                            setSettings(prev => ({
                                                ...prev,
                                                maxBbbRoomsPerSeller: Number(e.target.value),
                                            }))
                                        }
                                        disabled={!canWriteQuotas}
                                    />
                                </div>
                                <div className="space-y-1">
                                    <label className="text-xs font-medium text-muted-foreground">
                                        Preview Cap Minutes (1–120)
                                    </label>
                                    <Input
                                        type="number"
                                        value={settings.previewCapMinutes}
                                        onChange={e =>
                                            setSettings(prev => ({
                                                ...prev,
                                                previewCapMinutes: Number(e.target.value),
                                            }))
                                        }
                                        disabled={!canWriteQuotas}
                                    />
                                </div>
                            </CardContent>
                        </Card>
                    </div>
                </PageBlock>
            </PageLayout>
        </Page>
    );
}
