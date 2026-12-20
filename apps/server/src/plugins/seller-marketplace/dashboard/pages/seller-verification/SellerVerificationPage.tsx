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
import { ActiveChannelBound, STALE_CHANNEL_MESSAGE, useChannelWriteGuard } from '../../channel-binding.js';

import {
    APPROVE_SELLER_MUTATION,
    DELETE_SELLER_MUTATION,
    INITIATE_EMAIL_VERIFICATION_MUTATION,
    INITIATE_PHONE_OTP_MUTATION,
    MY_SELLER_READINESS_QUERY,
    REACTIVATE_SELLER_MUTATION,
    REJECT_SELLER_MUTATION,
    SELLER_VERIFICATION_QUEUE_QUERY,
    SUSPEND_SELLER_MUTATION,
    VERIFY_PHONE_OTP_MUTATION,
} from '../../gql/operations.js';

interface ReadinessView {
    sellerId: string;
    sellerName: string;
    channelId?: string | null;
    status: string;
    emailVerified: boolean;
    phoneVerified: boolean;
    testIntegrationVerified: boolean;
    liveCredentialsConfigured: boolean;
    livePaymentsEnabled: boolean;
    canPublishListings: boolean;
    canAcceptPrepaidPayments: boolean;
    canAcceptPostpaidEnquiries: boolean;
    canListPhysicalGoods: boolean;
    canUseBbb: boolean;
    approvedAt?: string | null;
    statusReason?: string | null;
    shipFromPostalCode?: string | null;
    shippingConfiguredAt?: string | null;
}

interface QueueItem {
    sellerId: string;
    sellerName: string;
    channelId?: string | null;
    channelCode?: string | null;
    contactEmail?: string | null;
    contactPhone?: string | null;
    readiness: ReadinessView;
}

function statusVariant(status: string): 'default' | 'success' | 'warning' | 'destructive' | 'outline' {
    switch (status) {
        case 'ACTIVE':
            return 'success';
        case 'PENDING_REVIEW':
        case 'CONTACT_VERIFIED':
            return 'warning';
        case 'REJECTED':
        case 'SUSPENDED':
            return 'destructive';
        default:
            return 'outline';
    }
}

/** Starts over when the Dashboard's active Channel changes, without a browser reload. */
export function SellerVerificationPage() {
    return (
        <ActiveChannelBound>
            <SellerVerificationPageContent />
        </ActiveChannelBound>
    );
}

function SellerVerificationPageContent() {
    const { hasPermissions } = usePermissions();
    const isPortalAdmin = hasPermissions(['ManageSellerVerification']);
    const channelStillActive = useChannelWriteGuard();
    const canDeleteSeller = hasPermissions(['DeleteMarketplaceSeller']);

    const [queue, setQueue] = useState<QueueItem[]>([]);
    const [myReadiness, setMyReadiness] = useState<ReadinessView | null>(null);
    const [loading, setLoading] = useState(true);
    const [errorMessage, setErrorMessage] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const [reasonInput, setReasonInput] = useState<Record<string, string>>({});
    const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
    const [otpCode, setOtpCode] = useState('');
    const [phoneOverride, setPhoneOverride] = useState('');

    const loadData = useCallback(async () => {
        setLoading(true);
        setErrorMessage(null);
        try {
            if (isPortalAdmin) {
                const res = await api.query<{ sellerVerificationQueue: QueueItem[] }>(
                    SELLER_VERIFICATION_QUEUE_QUERY,
                );
                setQueue(res.sellerVerificationQueue ?? []);
                setMyReadiness(null);
            } else {
                const res = await api.query<{ mySellerReadiness: ReadinessView }>(
                    MY_SELLER_READINESS_QUERY,
                );
                setMyReadiness(res.mySellerReadiness ?? null);
                setQueue([]);
            }
        } catch (err) {
            setErrorMessage(err instanceof Error ? err.message : 'Unable to load verification data.');
        } finally {
            setLoading(false);
        }
    }, [isPortalAdmin]);

    useEffect(() => {
        void loadData();
    }, [loadData]);

    const handleQueueAction = async (
        sellerId: string,
        action: 'approve' | 'reject' | 'suspend' | 'reactivate' | 'delete',
    ) => {
        setErrorMessage(null);
        setNotice(null);
        const reason = reasonInput[sellerId]?.trim() || '';
        try {
            if (action === 'approve') {
                await api.mutate(APPROVE_SELLER_MUTATION, { sellerId, reason: reason || undefined });
                setNotice('Seller approved and activated.');
            } else if (action === 'reject') {
                await api.mutate(REJECT_SELLER_MUTATION, {
                    sellerId,
                    reason: reason || 'Verification requirements not met',
                });
                setNotice('Seller rejected.');
            } else if (action === 'suspend') {
                await api.mutate(SUSPEND_SELLER_MUTATION, {
                    sellerId,
                    reason: reason || 'Suspended by portal operations',
                });
                setNotice('Seller suspended and sessions revoked.');
            } else if (action === 'delete') {
                if (!reason) {
                    setErrorMessage('Enter an audit reason before deleting a seller.');
                    return;
                }
                await api.mutate(DELETE_SELLER_MUTATION, {
                    sellerId,
                    reason,
                    confirm: true,
                });
                setPendingDeleteId(null);
                setNotice('Seller permanently deleted and Channel resources cleaned up.');
            } else {
                await api.mutate(REACTIVATE_SELLER_MUTATION, {
                    sellerId,
                    reason: reason || undefined,
                });
                setNotice('Seller reactivated.');
            }
            await loadData();
        } catch (err) {
            setErrorMessage(err instanceof Error ? err.message : 'Action failed.');
        }
    };

    const handleSendEmailVerification = async () => {
        setErrorMessage(null);
        setNotice(null);
        if (!channelStillActive()) {
            setErrorMessage(STALE_CHANNEL_MESSAGE);
            return;
        }
        try {
            await api.mutate(INITIATE_EMAIL_VERIFICATION_MUTATION);
            setNotice('Verification email queued for delivery to your registered contact email.');
        } catch (err) {
            setErrorMessage(err instanceof Error ? err.message : 'Unable to resend verification email.');
        }
    };

    const handleSendPhoneOtp = async () => {
        setErrorMessage(null);
        setNotice(null);
        if (!channelStillActive()) {
            setErrorMessage(STALE_CHANNEL_MESSAGE);
            return;
        }
        try {
            await api.mutate(INITIATE_PHONE_OTP_MUTATION, {
                phoneNumber: phoneOverride.trim() || undefined,
            });
            setNotice('One-time verification code sent to your contact phone.');
        } catch (err) {
            setErrorMessage(err instanceof Error ? err.message : 'Unable to send OTP.');
        }
    };

    const handleVerifyOtp = async () => {
        if (!otpCode.trim()) {
            return;
        }
        setErrorMessage(null);
        setNotice(null);
        if (!channelStillActive()) {
            setErrorMessage(STALE_CHANNEL_MESSAGE);
            return;
        }
        try {
            await api.mutate(VERIFY_PHONE_OTP_MUTATION, { otp: otpCode.trim() });
            setOtpCode('');
            setNotice('Phone number verified.');
            await loadData();
        } catch (err) {
            setErrorMessage(err instanceof Error ? err.message : 'Invalid OTP code.');
        }
    };

    return (
        <Page pageId="seller-marketplace-verification">
            <PageTitle>{isPortalAdmin ? 'Seller Verification Queue' : 'Seller Verification & Readiness'}</PageTitle>
            <PageActionBar>
                <Button variant="outline" onClick={() => void loadData()} disabled={loading}>
                    Refresh
                </Button>
            </PageActionBar>
            <PageLayout>
                <PageBlock column="main" blockId="seller-verification-content" layout="bare">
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

                        {isPortalAdmin ? (
                            queue.length === 0 && !loading ? (
                                <Card>
                                    <CardContent className="py-8 text-sm text-muted-foreground">
                                        No sellers found in the verification queue.
                                    </CardContent>
                                </Card>
                            ) : (
                                queue.map(item => (
                                    <Card key={item.sellerId}>
                                        <CardHeader className="flex flex-row items-start justify-between gap-4">
                                            <div>
                                                <CardTitle className="text-base">{item.sellerName}</CardTitle>
                                                <CardDescription>
                                                    Channel: {item.channelCode ?? 'Unassigned'} | Email:{' '}
                                                    {item.contactEmail ?? 'N/A'} | Phone:{' '}
                                                    {item.contactPhone ?? 'N/A'}
                                                </CardDescription>
                                            </div>
                                            <Badge variant={statusVariant(item.readiness.status)}>
                                                {item.readiness.status}
                                            </Badge>
                                        </CardHeader>
                                        <CardContent className="space-y-4">
                                            <div className="flex flex-wrap gap-2 text-xs">
                                                <Badge variant={item.readiness.emailVerified ? 'success' : 'outline'}>
                                                    Email {item.readiness.emailVerified ? 'Verified' : 'Unverified'}
                                                </Badge>
                                                <Badge variant={item.readiness.phoneVerified ? 'success' : 'outline'}>
                                                    Phone {item.readiness.phoneVerified ? 'Verified' : 'Unverified'}
                                                </Badge>
                                                <Badge variant={item.readiness.testIntegrationVerified ? 'success' : 'outline'}>
                                                    Payment Test {item.readiness.testIntegrationVerified ? 'Verified' : 'Pending'}
                                                </Badge>
                                                <Badge variant={item.readiness.livePaymentsEnabled ? 'success' : 'outline'}>
                                                    Live Payments {item.readiness.livePaymentsEnabled ? 'Enabled' : 'Disabled'}
                                                </Badge>
                                                <Badge variant={item.readiness.canListPhysicalGoods ? 'success' : 'outline'}>
                                                    Physical Goods {item.readiness.canListPhysicalGoods ? 'Ready' : 'Not Configured'}
                                                </Badge>
                                            </div>

                                            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                                                <Input
                                                    placeholder="Audit reason / review notes (required for Delete)"
                                                    value={reasonInput[item.sellerId] ?? ''}
                                                    onChange={e =>
                                                        setReasonInput(prev => ({
                                                            ...prev,
                                                            [item.sellerId]: e.target.value,
                                                        }))
                                                    }
                                                />
                                                <div className="flex flex-wrap gap-2">
                                                    {item.readiness.status !== 'ACTIVE' && (
                                                        <Button
                                                            size="sm"
                                                            onClick={() =>
                                                                void handleQueueAction(
                                                                    item.sellerId,
                                                                    item.readiness.status === 'SUSPENDED'
                                                                        ? 'reactivate'
                                                                        : 'approve',
                                                                )
                                                            }
                                                        >
                                                            {item.readiness.status === 'SUSPENDED'
                                                                ? 'Reactivate'
                                                                : 'Approve Seller'}
                                                        </Button>
                                                    )}
                                                    {item.readiness.status === 'ACTIVE' && (
                                                        <Button
                                                            size="sm"
                                                            variant="destructive"
                                                            onClick={() =>
                                                                void handleQueueAction(item.sellerId, 'suspend')
                                                            }
                                                        >
                                                            Suspend
                                                        </Button>
                                                    )}
                                                    {item.readiness.status !== 'REJECTED' &&
                                                        item.readiness.status !== 'ACTIVE' && (
                                                            <Button
                                                                size="sm"
                                                                variant="outline"
                                                                onClick={() =>
                                                                    void handleQueueAction(item.sellerId, 'reject')
                                                                }
                                                            >
                                                                Reject
                                                            </Button>
                                                        )}
                                                    {canDeleteSeller &&
                                                        (pendingDeleteId === item.sellerId ? (
                                                            <>
                                                                <Button
                                                                    size="sm"
                                                                    variant="destructive"
                                                                    onClick={() =>
                                                                        void handleQueueAction(
                                                                            item.sellerId,
                                                                            'delete',
                                                                        )
                                                                    }
                                                                >
                                                                    Confirm Delete
                                                                </Button>
                                                                <Button
                                                                    size="sm"
                                                                    variant="outline"
                                                                    onClick={() => setPendingDeleteId(null)}
                                                                >
                                                                    Cancel
                                                                </Button>
                                                            </>
                                                        ) : (
                                                            <Button
                                                                size="sm"
                                                                variant="outline"
                                                                onClick={() =>
                                                                    setPendingDeleteId(item.sellerId)
                                                                }
                                                            >
                                                                Delete Seller
                                                            </Button>
                                                        ))}
                                                </div>
                                            </div>
                                        </CardContent>
                                    </Card>
                                ))
                            )
                        ) : myReadiness ? (
                            <Card>
                                <CardHeader className="flex flex-row items-start justify-between">
                                    <div>
                                        <CardTitle>{myReadiness.sellerName}</CardTitle>
                                        <CardDescription>
                                            Verification & capability readiness for your Channel
                                        </CardDescription>
                                    </div>
                                    <Badge variant={statusVariant(myReadiness.status)}>
                                        {myReadiness.status}
                                    </Badge>
                                </CardHeader>
                                <CardContent className="space-y-4">
                                    <div className="flex flex-wrap gap-2">
                                        <Badge variant={myReadiness.emailVerified ? 'success' : 'warning'}>
                                            Email {myReadiness.emailVerified ? 'Verified' : 'Pending'}
                                        </Badge>
                                        <Badge variant={myReadiness.phoneVerified ? 'success' : 'warning'}>
                                            Phone {myReadiness.phoneVerified ? 'Verified' : 'Pending'}
                                        </Badge>
                                        <Badge variant={myReadiness.canPublishListings ? 'success' : 'outline'}>
                                            Publish Listings: {myReadiness.canPublishListings ? 'Allowed' : 'Blocked'}
                                        </Badge>
                                        <Badge variant={myReadiness.canAcceptPrepaidPayments ? 'success' : 'outline'}>
                                            Prepaid Checkout: {myReadiness.canAcceptPrepaidPayments ? 'Ready' : 'Not Ready'}
                                        </Badge>
                                        <Badge variant={myReadiness.canListPhysicalGoods ? 'success' : 'outline'}>
                                            Physical Goods: {myReadiness.canListPhysicalGoods ? 'Ready' : 'Shipping Not Configured'}
                                        </Badge>
                                    </div>

                                    {!myReadiness.emailVerified && (
                                        <div className="flex items-center justify-between rounded-md border p-3">
                                            <span className="text-sm">Confirm your registered contact email address.</span>
                                            <Button size="sm" variant="outline" onClick={() => void handleSendEmailVerification()}>
                                                Resend Verification Email
                                            </Button>
                                        </div>
                                    )}

                                    {!myReadiness.phoneVerified && (
                                        <div className="space-y-2 rounded-md border p-3">
                                            <div className="text-sm font-medium">Verify Contact Phone via OTP</div>
                                            <div className="flex flex-col gap-2 sm:flex-row">
                                                <Input
                                                    placeholder="Phone number (optional override)"
                                                    value={phoneOverride}
                                                    onChange={e => setPhoneOverride(e.target.value)}
                                                />
                                                <Button size="sm" variant="outline" onClick={() => void handleSendPhoneOtp()}>
                                                    Send OTP
                                                </Button>
                                            </div>
                                            <div className="flex flex-col gap-2 sm:flex-row">
                                                <Input
                                                    placeholder="Enter 6-digit OTP"
                                                    value={otpCode}
                                                    onChange={e => setOtpCode(e.target.value)}
                                                />
                                                <Button size="sm" onClick={() => void handleVerifyOtp()}>
                                                    Verify OTP
                                                </Button>
                                            </div>
                                        </div>
                                    )}
                                </CardContent>
                            </Card>
                        ) : (
                            !loading && (
                                <Card>
                                    <CardContent className="py-8 text-sm text-muted-foreground">
                                        Switch into a seller Channel to view channel-level verification readiness.
                                    </CardContent>
                                </Card>
                            )
                        )}
                    </div>
                </PageBlock>
            </PageLayout>
        </Page>
    );
}
