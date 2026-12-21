import { ReviewsPlugin } from '../reviews.plugin';
import { describe, expect, it, vi } from 'vitest';

import {
    REVIEW_SUBMISSION_CLOSED_CODE,
    ReviewSubmissionClosedError,
    assertSubmissionOpen,
    describeSubmissionGate,
} from '../review-submission-gate';
import { reviewsShopApiSchema } from '../api/reviews-schema';
import { ReviewEligibilityReason } from '../review.types';

describe('submission gate module', () => {
    it('assertSubmissionOpen throws only while closed', () => {
        expect(() => assertSubmissionOpen({ submissionOpen: false })).toThrow(ReviewSubmissionClosedError);
        expect(() => assertSubmissionOpen({ submissionOpen: true })).not.toThrow();
    });

    it('the error carries the stable code', () => {
        const error = new ReviewSubmissionClosedError();
        expect(REVIEW_SUBMISSION_CLOSED_CODE).toBe('REVIEW_SUBMISSION_CLOSED');
        expect(error.code).toBe('REVIEW_SUBMISSION_CLOSED');
        expect(error.extensions.code).toBe('REVIEW_SUBMISSION_CLOSED');
    });

    it('describes the gate for the startup log, and warns when it is open in a production-like environment', () => {
        expect(describeSubmissionGate({ submissionOpen: false, warnWhenSubmissionOpen: true })).toMatchObject({ level: 'info', message: expect.stringContaining('CLOSED') });
        expect(describeSubmissionGate({ submissionOpen: true, warnWhenSubmissionOpen: false })).toEqual({ level: 'info', message: 'Review submission is open.' });
        const warning = describeSubmissionGate({ submissionOpen: true, warnWhenSubmissionOpen: true });
        expect(warning.level).toBe('warn');
        expect(warning.message).toMatch(/OPEN in a production environment/);
        expect(warning.message).toMatch(/DEC-074 item 3/);
    });

    it('the plugin logs through Vendure Logger at bootstrap: info when closed, warn when open in production', async () => {
        const { Logger } = await import('@vendure/core');
        const info = vi.spyOn(Logger, 'info').mockImplementation(() => undefined);
        const warn = vi.spyOn(Logger, 'warn').mockImplementation(() => undefined);
        const before = ReviewsPlugin.options;
        try {
            ReviewsPlugin.options = { ...before, submissionOpen: false, warnWhenSubmissionOpen: true };
            new ReviewsPlugin().onApplicationBootstrap();
            expect(info).toHaveBeenCalledTimes(1);
            expect(warn).not.toHaveBeenCalled();
            ReviewsPlugin.options = { ...before, submissionOpen: true, warnWhenSubmissionOpen: true };
            new ReviewsPlugin().onApplicationBootstrap();
            expect(warn).toHaveBeenCalledTimes(1);
            expect(warn.mock.calls[0][1]).toBe('ReviewsPlugin');
        } finally {
            ReviewsPlugin.options = before;
            info.mockRestore();
            warn.mockRestore();
        }
    });

    it('the Shop schema lists every ReviewEligibilityReason, including SUBMISSION_CLOSED, in step with the TypeScript enum', () => {
        const sdl = reviewsShopApiSchema.loc!.source.body;
        const block = /enum ReviewEligibilityReason \{([\s\S]*?)\n    \}/.exec(sdl)![1];
        const names = block.split('\n').map(l => l.trim()).filter(l => /^[A-Z_]+$/.test(l));
        expect(names.sort()).toEqual(Object.values(ReviewEligibilityReason).sort());
        expect(names).toContain('SUBMISSION_CLOSED');
    });
});
