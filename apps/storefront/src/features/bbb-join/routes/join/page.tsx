import type {Metadata} from 'next';
import {Suspense} from 'react';
import {Loader2} from 'lucide-react';
import {Card, CardContent, CardDescription, CardHeader, CardTitle} from '@/components/ui/card';
import {BbbJoinContent} from './bbb-join-content';

// The link holds a secret token: keep it out of search results and out of Referer headers.
export const metadata: Metadata = {
    title: 'Join your session',
    description: 'Join a one-to-one live session.',
    robots: {index: false, follow: false},
    referrer: 'no-referrer',
};

export default function BbbJoinPage({params}: PageProps<'/[locale]/bbb/join/[token]'>) {
    return (
        <div className="flex min-h-screen items-center justify-center px-4">
            <div className="w-full max-w-md space-y-6">
                <Suspense
                    fallback={
                        <Card>
                            <CardHeader>
                                <CardTitle>Checking your link…</CardTitle>
                                <CardDescription>Please wait a moment.</CardDescription>
                            </CardHeader>
                            <CardContent className="flex justify-center py-4">
                                <Loader2 className="h-10 w-10 animate-spin text-primary" />
                            </CardContent>
                        </Card>
                    }
                >
                    <BbbJoinContent params={params} />
                </Suspense>
            </div>
        </div>
    );
}
