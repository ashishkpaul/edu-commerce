import type { ListQueryOptions } from '@vendure/core';

import type { ServiceEnquiry } from '../../entities/service-enquiry.entity';

/** What the Admin API hands the enquiry list resolvers: the older `skip`/`take` arguments and Vendure's generated `options`. */
export interface EnquiryListArgs {
    skip?: number | null;
    take?: number | null;
    options?: ListQueryOptions<ServiceEnquiry> | null;
}

export const ENQUIRY_LIST_DEFAULT_TAKE = 25;
export const ENQUIRY_LIST_MAX_TAKE = 100;

/**
 * Builds the options passed to `ListQueryBuilder` for an enquiry list (DEC-098).
 *
 * Vendure adds `options` (sort, filter, filterOperator, skip, take) to every query that returns a `PaginatedList`.
 * These queries also still accept the older `skip` and `take` arguments, so existing callers keep working: a value in
 * `options` wins over the same value in the older argument. `take` is capped at 100 as before. When the caller names no
 * sort, newest first is used, with the id as tie-breaker, so paging is stable.
 *
 * The Channel or portal scope is not decided here. The service passes it to the builder as its own condition, which
 * Vendure combines with the caller's filter by AND.
 */
export function enquiryListOptions(args: EnquiryListArgs): ListQueryOptions<ServiceEnquiry> {
    const options = args.options ?? {};
    const hasSort = !!options.sort && Object.keys(options.sort).length > 0;
    return {
        ...options,
        skip: options.skip ?? args.skip ?? 0,
        take: Math.min(options.take ?? args.take ?? ENQUIRY_LIST_DEFAULT_TAKE, ENQUIRY_LIST_MAX_TAKE),
        sort: hasSort ? options.sort : ({ createdAt: 'DESC', id: 'DESC' } as never),
    };
}
