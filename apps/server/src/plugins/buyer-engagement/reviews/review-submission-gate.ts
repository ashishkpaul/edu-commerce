import { I18nError, LogLevel } from '@vendure/core';

import { ResolvedReviewsPluginOptions } from './reviews.options';

/** The stable value of `extensions.code` when review submission is closed. Clients match on this, not the message. */
export const REVIEW_SUBMISSION_CLOSED_CODE = 'REVIEW_SUBMISSION_CLOSED';

/**
 * Thrown by `submitProductReview` and `updateProductReview` while the submission gate is closed
 * (DEC-074 item 3: review retention is with Legal, so no new review content may be stored yet).
 * It carries no identifiers and no review text.
 */
export class ReviewSubmissionClosedError extends I18nError {
    constructor() {
        super('Reviews are not open for submission yet.', {}, REVIEW_SUBMISSION_CLOSED_CODE, LogLevel.Warn);
    }
}

/**
 * Called first in every operation that stores new or changed review content, before any read, check or write,
 * so a refused call leaves no trace. Reading, deleting, reporting and moderation never call it.
 */
export function assertSubmissionOpen(options: Pick<ResolvedReviewsPluginOptions, 'submissionOpen'>): void {
    if (!options.submissionOpen) {
        throw new ReviewSubmissionClosedError();
    }
}

/** What to log once at startup about the gate. Pure, so it can be tested. */
export function describeSubmissionGate(
    options: Pick<ResolvedReviewsPluginOptions, 'submissionOpen' | 'warnWhenSubmissionOpen'>,
): { level: 'info' | 'warn'; message: string } {
    if (!options.submissionOpen) {
        return {
            level: 'info',
            message:
                'Review submission is CLOSED (submitProductReview and updateProductReview are refused). Set REVIEWS_SUBMISSION_OPEN=true to open it once the review retention rule (DEC-074 item 3) is decided.',
        };
    }
    if (options.warnWhenSubmissionOpen) {
        return {
            level: 'warn',
            message:
                'Review submission is OPEN in a production environment (REVIEWS_SUBMISSION_OPEN=true). Review retention (DEC-074 item 3) is a Legal decision: confirm it is made before real customers submit reviews.',
        };
    }
    return { level: 'info', message: 'Review submission is open.' };
}
