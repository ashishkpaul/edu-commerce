import { CustomFieldConfig, LanguageCode } from '@vendure/core';

/**
 * `dispatchStatus` (ADR-020 section 1). Nullable string, stored as written by the dispatch code.
 * - `public: false`: not exposed in the Shop API.
 * - `readonly: true`: cannot be set through any API input, so a seller or administrator cannot write it.
 * The service layer (the dispatch worker, from PR C) is the only writer.
 */
export const fulfilmentDispatchFulfillmentFields: CustomFieldConfig[] = [
    {
        name: 'dispatchStatus',
        type: 'string',
        nullable: true,
        public: false,
        readonly: true,
        label: [{ languageCode: LanguageCode.en, value: 'Dispatch status' }],
        description: [
            {
                languageCode: LanguageCode.en,
                value: 'Set by the dispatch system only: QUEUED, ACCEPTED, FAILED or CANCEL_REQUESTED.',
            },
        ],
    },
];
