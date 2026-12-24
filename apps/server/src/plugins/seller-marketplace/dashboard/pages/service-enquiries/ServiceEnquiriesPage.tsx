import { Badge, DetailPageButton, ListPage } from '@/vdb/index.js';
import type { AnyRoute } from '@tanstack/react-router';
import React from 'react';

import { ActiveChannelBound } from '../../channel-binding.js';
import { serviceEnquiryListDocument } from '../../gql/documents.js';
import {
    ENQUIRY_STATUS_FILTER_OPTIONS,
    enquiryStatusLabel,
    enquiryStatusVariant,
} from './enquiry-presentation.js';

/**
 * Service Enquiries as a native Vendure list page: server-side paging, sorting, search and a status filter. The
 * rows are the active Channel's enquiries only (the server scopes them; a filter here can narrow but never widen).
 * Open an enquiry to read the message and act on it. Starts over when the active Channel changes.
 */
export function ServiceEnquiriesPage({ route }: Readonly<{ route: AnyRoute }>) {
    return (
        <ActiveChannelBound>
            <ListPage
                pageId="seller-marketplace-enquiries"
                title="Service Enquiries"
                route={route}
                listQuery={serviceEnquiryListDocument}
                defaultSort={[{ id: 'createdAt', desc: true }]}
                defaultVisibility={{
                    code: true,
                    createdAt: true,
                    buyerName: true,
                    buyerEmail: true,
                    status: true,
                    pricingDisplayModeSnapshot: true,
                    indicativePriceSnapshot: true,
                    buyerPhone: false,
                }}
                defaultColumnOrder={[
                    'code',
                    'createdAt',
                    'buyerName',
                    'buyerEmail',
                    'status',
                    'pricingDisplayModeSnapshot',
                    'indicativePriceSnapshot',
                    'buyerPhone',
                ]}
                searchPlaceholder="Search by code, buyer name or email..."
                onSearchTermChange={term => ({
                    _or: [
                        { code: { contains: term } },
                        { buyerName: { contains: term } },
                        { buyerEmail: { contains: term } },
                    ],
                })}
                facetedFilters={{
                    status: { title: 'Status', options: ENQUIRY_STATUS_FILTER_OPTIONS },
                }}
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
                    pricingDisplayModeSnapshot: { header: 'Pricing' },
                    indicativePriceSnapshot: { header: 'Indicative price' },
                    buyerName: { header: 'Buyer' },
                    buyerEmail: { header: 'Email' },
                    buyerPhone: { header: 'Phone' },
                }}
            />
        </ActiveChannelBound>
    );
}
