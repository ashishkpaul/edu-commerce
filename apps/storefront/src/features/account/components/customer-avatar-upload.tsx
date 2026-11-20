'use client';

import { useState, useCallback } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { toast } from 'sonner';
import { Avatar, AvatarImage, AvatarFallback } from '@/components/ui/avatar';
import { graphql } from '@/platform/vendure/graphql';
import { uploadAvatarAction } from '@/features/account/upload-avatar-action';

export interface CustomerAvatarUploadProps {
    customer: {
        id: string;
        firstName: string;
        lastName: string;
        emailAddress: string;
        customFields?: {
            avatar?: {
                id: string;
                preview: string;
                source: string;
            } | null;
        } | null;
    } | null;
    onAvatarUpdated?: (avatarUrl: string | null) => void;
}

const SetCustomerAvatarDocument = graphql(`
    mutation SetCustomerAvatar($file: Upload!) {
        setCustomerAvatar(file: $file) {
            id
            preview
            source
        }
    }
`);

/**
 * CustomerAvatarUpload allows an authenticated customer to upload an avatar image.
 *
 * The uploaded file is sent to the Shop API via a Next.js Server Action
 * (`uploadAvatarAction`), which runs on the server and can safely read the
 * HTTP-only auth cookie and forward the multipart file upload to Vendure.
 */
export function CustomerAvatarUpload({ customer, onAvatarUpdated }: CustomerAvatarUploadProps) {
    const t = useTranslations('Account');
    const [isUploading, setIsUploading] = useState(false);
    const [previewUrl, setPreviewUrl] = useState<string | null>(null);

    const currentAvatarUrl = customer?.customFields?.avatar?.preview || null;

    const handleFileChange = useCallback(
        async (event: React.ChangeEvent<HTMLInputElement>) => {
            const file = event.target.files?.[0];
            if (!file) return;

            setIsUploading(true);

            try {
                const formData = new FormData();
                formData.append('file', file);

                const result = await uploadAvatarAction(formData);

                if (result.success && result.previewUrl) {
                    setPreviewUrl(result.previewUrl);
                    onAvatarUpdated?.(result.previewUrl);
                    toast.success(t('avatarUpdated'));
                } else {
                    toast.error(result.error || t('avatarUploadFailed'));
                }
            } catch (error) {
                console.error('Avatar upload failed:', error);
                toast.error(t('avatarUploadFailed'));
            } finally {
                setIsUploading(false);
                // Reset the file input so the same file can be selected again
                event.target.value = '';
            }
        },
        [t, onAvatarUpdated],
    );

    const displayUrl = previewUrl || currentAvatarUrl;

    return (
        <Card>
            <CardHeader>
                <CardTitle>{t('avatarTitle')}</CardTitle>
                <CardDescription>{t('avatarDescription')}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
                <div className="flex flex-col items-center space-y-3">
                    {displayUrl ? (
                        <Avatar className="w-24 h-24">
                            <AvatarImage src={displayUrl} alt="Customer avatar" />
                        </Avatar>
                    ) : (
                        <Avatar className="w-24 h-24">
                            <AvatarFallback>{customer?.firstName?.charAt(0) || '?'}</AvatarFallback>
                        </Avatar>
                    )}
                    <Label htmlFor="avatar-upload" className="flex items-center space-x-2 cursor-pointer">
                        <Button
                            id="avatar-upload"
                            variant="outline"
                            size="sm"
                            disabled={isUploading}
                            onClick={() => {
                                const input = document.getElementById('avatar-file-input') as HTMLInputElement | null;
                                input?.click();
                            }}
                        >
                            {isUploading ? t('uploading') : t('chooseFile')}
                        </Button>
                        <input
                            id="avatar-file-input"
                            type="file"
                            accept="image/*"
                            className="hidden"
                            onChange={handleFileChange}
                        />
                    </Label>
                </div>
            </CardContent>
        </Card>
    );
}