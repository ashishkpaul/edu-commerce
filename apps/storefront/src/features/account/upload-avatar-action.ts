'use server';

import { cookies } from 'next/headers';

const VENDURE_API_URL =
    process.env.VENDURE_SHOP_API_URL ||
    process.env.NEXT_PUBLIC_VENDURE_SHOP_API_URL ||
    'https://readonlydemo.vendure.io/shop-api';
const VENDURE_CHANNEL_TOKEN_HEADER =
    process.env.VENDURE_CHANNEL_TOKEN_HEADER || 'vendure-token';
const VENDURE_CHANNEL_TOKEN =
    process.env.VENDURE_CHANNEL_TOKEN ||
    process.env.NEXT_PUBLIC_VENDURE_CHANNEL_TOKEN ||
    '__default_channel__';
const AUTH_TOKEN_COOKIE =
    process.env.VENDURE_AUTH_TOKEN_COOKIE || 'vendure-auth-token';

const SET_CUSTOMER_AVATAR_MUTATION = `
    mutation SetCustomerAvatar($file: Upload!) {
        setCustomerAvatar(file: $file) {
            id
            preview
            source
        }
    }
`;

interface UploadAvatarResult {
    success: boolean;
    previewUrl?: string | null;
    error?: string;
}

/**
 * Server Action to upload a customer avatar via the Vendure Shop API.
 *
 * Runs on the server so it can safely read the HTTP-only auth cookie
 * and forward the multipart file upload to the Vendure GraphQL API.
 */
export async function uploadAvatarAction(
    formData: FormData,
): Promise<UploadAvatarResult> {
    'use server';

    const file = formData.get('file') as File | null;
    if (!file) {
        return { success: false, error: 'No file provided' };
    }

    // Validate file type
    if (!file.type.startsWith('image/')) {
        return { success: false, error: 'Please select a valid image file.' };
    }

    // Validate file size (max 5MB)
    const maxSize = 5 * 1024 * 1024;
    if (file.size > maxSize) {
        return { success: false, error: 'File must be smaller than 5 MB.' };
    }

    // Read the auth token from the HTTP-only cookie
    const cookieStore = await cookies();
    const authToken = cookieStore.get(AUTH_TOKEN_COOKIE)?.value;

    if (!authToken) {
        return { success: false, error: 'Not authenticated' };
    }

    if (!VENDURE_API_URL) {
        return {
            success: false,
            error: 'Vendure Shop API URL is not configured',
        };
    }

    // Build the GraphQL multipart request per the spec:
    // https://github.com/jaydenseric/graphql-multipart-request-spec
    const operations = {
        query: SET_CUSTOMER_AVATAR_MUTATION,
        variables: {
            file: null,
        },
    };

    const map = {
        '0': ['variables.file'],
    };

    const multipartFormData = new FormData();
    multipartFormData.append('operations', JSON.stringify(operations));
    multipartFormData.append('map', JSON.stringify(map));
    multipartFormData.append('0', file);

    const headers: Record<string, string> = {
        Authorization: `Bearer ${authToken}`,
        [VENDURE_CHANNEL_TOKEN_HEADER]: VENDURE_CHANNEL_TOKEN,
    };

    try {
        const response = await fetch(VENDURE_API_URL, {
            method: 'POST',
            headers,
            body: multipartFormData,
        });

        if (!response.ok) {
            return {
                success: false,
                error: `HTTP error! status: ${response.status}`,
            };
        }

        const result = await response.json();

        if (result.errors) {
            return {
                success: false,
                error: result.errors
                    .map((e: { message: string }) => e.message)
                    .join(', '),
            };
        }

        if (!result.data) {
            return { success: false, error: 'No data returned from Vendure API' };
        }

        const newAvatar = result.data.setCustomerAvatar as {
            id: string;
            preview: string;
            source: string;
        };

        return {
            success: true,
            previewUrl: newAvatar.preview || null,
        };
    } catch (error) {
        console.error('Avatar upload failed:', error);
        return {
            success: false,
            error: error instanceof Error ? error.message : 'Unknown error',
        };
    }
}