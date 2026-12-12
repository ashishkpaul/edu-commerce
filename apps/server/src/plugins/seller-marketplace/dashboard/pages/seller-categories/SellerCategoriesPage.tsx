import {
    Badge,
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

import {
    CREATE_SELLER_CATEGORY_MUTATION,
    RECONCILE_SELLER_CATEGORY_CHANNELS_MUTATION,
    SELLER_CATEGORIES_ADMIN_QUERY,
    UPDATE_SELLER_CATEGORY_MUTATION,
} from '../../gql/operations.js';

interface SellerCategoryItem {
    id: string;
    code: string;
    name: string;
    description?: string | null;
    facetIds: string[];
    collectionIds: string[];
    allowedClassifications?: string[] | null;
    isActive: boolean;
    sortOrder: number;
}

export function SellerCategoriesPage() {
    const { hasPermissions } = usePermissions();
    const canManage = hasPermissions(['ManageSellerCategories']);

    const [categories, setCategories] = useState<SellerCategoryItem[]>([]);
    const [loading, setLoading] = useState(true);
    const [errorMessage, setErrorMessage] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);

    const [code, setCode] = useState('');
    const [name, setName] = useState('');
    const [description, setDescription] = useState('');
    const [facetIdsText, setFacetIdsText] = useState('');
    const [collectionIdsText, setCollectionIdsText] = useState('');

    const loadCategories = useCallback(async () => {
        setLoading(true);
        setErrorMessage(null);
        try {
            const res = await api.query<{ sellerCategories: SellerCategoryItem[] }>(
                SELLER_CATEGORIES_ADMIN_QUERY,
                { includeInactive: true },
            );
            setCategories(res.sellerCategories ?? []);
        } catch (err) {
            setErrorMessage(err instanceof Error ? err.message : 'Unable to load seller categories.');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        void loadCategories();
    }, [loadCategories]);

    const handleCreate = async () => {
        setErrorMessage(null);
        setNotice(null);
        try {
            const facetIds = facetIdsText
                .split(',')
                .map(s => s.trim())
                .filter(Boolean);
            const collectionIds = collectionIdsText
                .split(',')
                .map(s => s.trim())
                .filter(Boolean);
            await api.mutate(CREATE_SELLER_CATEGORY_MUTATION, {
                input: {
                    code: code.trim(),
                    name: name.trim(),
                    description: description.trim() || undefined,
                    facetIds,
                    collectionIds,
                },
            });
            setCode('');
            setName('');
            setDescription('');
            setFacetIdsText('');
            setCollectionIdsText('');
            setNotice('Seller category created.');
            await loadCategories();
        } catch (err) {
            setErrorMessage(err instanceof Error ? err.message : 'Unable to create category.');
        }
    };

    const toggleActive = async (item: SellerCategoryItem) => {
        setErrorMessage(null);
        setNotice(null);
        try {
            await api.mutate(UPDATE_SELLER_CATEGORY_MUTATION, {
                id: item.id,
                input: { isActive: !item.isActive },
            });
            setNotice(`Updated ${item.code}.`);
            await loadCategories();
        } catch (err) {
            setErrorMessage(err instanceof Error ? err.message : 'Unable to update category.');
        }
    };

    const syncSellerChannels = async () => {
        setErrorMessage(null);
        setNotice(null);
        try {
            const res = (await api.mutate(RECONCILE_SELLER_CATEGORY_CHANNELS_MUTATION, {})) as {
                reconcileSellerCategoryChannels: { scanned: number; synced: number; failed: number; skipped: number };
            };
            const r = res.reconcileSellerCategoryChannels;
            setNotice(
                `Seller Channels checked: ${r.scanned}. Synced ${r.synced}, skipped ${r.skipped}, failed ${r.failed}.`,
            );
        } catch (err) {
            setErrorMessage(err instanceof Error ? err.message : 'Unable to sync seller Channels.');
        }
    };

    return (
        <Page pageId="seller-marketplace-categories">
            <PageTitle>Seller Categories</PageTitle>
            <PageActionBar>
                <Button variant="outline" onClick={() => void loadCategories()} disabled={loading}>
                    Refresh
                </Button>
                {canManage && (
                    <Button variant="outline" onClick={() => void syncSellerChannels()}>
                        Sync seller Channels
                    </Button>
                )}
            </PageActionBar>
            <PageLayout>
                <PageBlock column="main" blockId="seller-categories-content" layout="bare">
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

                        {canManage && (
                            <Card>
                                <CardHeader>
                                    <CardTitle className="text-base">Create Category Mapping</CardTitle>
                                    <CardDescription>
                                        Map a seller-facing category code to platform Facet and Collection IDs.
                                    </CardDescription>
                                </CardHeader>
                                <CardContent className="grid gap-3 sm:grid-cols-2">
                                    <Input
                                        placeholder="Category code (e.g. live-tutoring)"
                                        value={code}
                                        onChange={e => setCode(e.target.value)}
                                    />
                                    <Input
                                        placeholder="Display name"
                                        value={name}
                                        onChange={e => setName(e.target.value)}
                                    />
                                    <Input
                                        placeholder="Facet IDs (comma-separated)"
                                        value={facetIdsText}
                                        onChange={e => setFacetIdsText(e.target.value)}
                                    />
                                    <Input
                                        placeholder="Collection IDs (comma-separated)"
                                        value={collectionIdsText}
                                        onChange={e => setCollectionIdsText(e.target.value)}
                                    />
                                    <Input
                                        className="sm:col-span-2"
                                        placeholder="Description (optional)"
                                        value={description}
                                        onChange={e => setDescription(e.target.value)}
                                    />
                                    <div>
                                        <Button onClick={() => void handleCreate()}>
                                            Create Category
                                        </Button>
                                    </div>
                                </CardContent>
                            </Card>
                        )}

                        {categories.length === 0 && !loading ? (
                            <Card>
                                <CardContent className="py-8 text-sm text-muted-foreground">
                                    No seller categories defined yet.
                                </CardContent>
                            </Card>
                        ) : (
                            categories.map(cat => (
                                <Card key={cat.id}>
                                    <CardHeader className="flex flex-row items-start justify-between gap-4">
                                        <div>
                                            <CardTitle className="text-base">
                                                {cat.name} ({cat.code})
                                            </CardTitle>
                                            <CardDescription>
                                                Facets: {cat.facetIds.join(', ') || 'None'} • Collections:{' '}
                                                {cat.collectionIds.join(', ') || 'None'}
                                            </CardDescription>
                                        </div>
                                        <div className="flex items-center gap-2">
                                            <Badge variant={cat.isActive ? 'success' : 'outline'}>
                                                {cat.isActive ? 'Active' : 'Inactive'}
                                            </Badge>
                                            {canManage && (
                                                <Button
                                                    size="sm"
                                                    variant="outline"
                                                    onClick={() => void toggleActive(cat)}
                                                >
                                                    {cat.isActive ? 'Deactivate' : 'Activate'}
                                                </Button>
                                            )}
                                        </div>
                                    </CardHeader>
                                </Card>
                            ))
                        )}
                    </div>
                </PageBlock>
            </PageLayout>
        </Page>
    );
}
