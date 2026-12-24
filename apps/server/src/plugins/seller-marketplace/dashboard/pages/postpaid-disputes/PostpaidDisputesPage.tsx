import { Badge, DetailPageButton, ListPage } from '@/vdb/index.js';
import type { AnyRoute } from '@tanstack/react-router';
import React from 'react';

import { ActiveChannelBound } from '../../channel-binding.js';
import { disputedEnquiryListDocument } from '../../gql/documents.js';
import { enquiryStatusLabel, enquiryStatusVariant } from '../service-enquiries/enquiry-presentation.js';

/**
 * Disputed postpaid completions awaiting review, as a native Vendure list page. Open a row to read the dispute and
 * decide it. Starts over when the active Channel changes.
 */
export function PostpaidDisputesPage({ route }: Readonly<{ route: AnyRoute }>) {
    return (
        <ActiveChannelBound>
            <ListPage
                pageId="seller-marketplace-postpaid-disputes"
                title="Postpaid Completion Disputes"
                route={route}
                listQuery={disputedEnquiryListDocument}
                defaultSort={[{ id: 'buyerDisputedAt', desc: true }]}
                defaultColumnOrder={[
                    'code',
                    'buyerDisputedAt',
                    'buyerName',
                    'buyerEmail',
                    'disputeCategory',
                    'status',
                    'channelId',
                    'createdAt',
                ]}
                defaultVisibility={{ createdAt: false }}
                searchPlaceholder="Search by code, buyer name or email..."
                onSearchTermChange={term => ({
                    _or: [
                        { code: { contains: term } },
                        { buyerName: { contains: term } },
                        { buyerEmail: { contains: term } },
                    ],
                })}
                customizeColumns={{
                    code: {
                        header: 'Code',
                        cell: ({ row }) => <DetailPageButton id={row.original.id} label={row.original.code} />,
                    },
                    status: {
                        header: 'Status',
                        cell: ({ row }) => (
                            <Badge variant={enquiryStatusVariant(row.original.status)}>
                                {enquiryStatusLabel(row.original.status)}
                            </Badge>
                        ),
                    },
                    buyerDisputedAt: { header: 'Disputed' },
                    disputeCategory: { header: 'Category' },
                    channelId: { header: 'Channel' },
                    buyerName: { header: 'Buyer' },
                    buyerEmail: { header: 'Email' },
                    createdAt: { header: 'Enquiry created' },
                }}
            />
        </ActiveChannelBound>
    );
}
