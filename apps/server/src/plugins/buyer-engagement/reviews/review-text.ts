import { UserInputError } from '@vendure/core';

import { REVIEW_RATING_MAX, REVIEW_RATING_MIN } from './review.types';

/**
 * Trims text, normalises line endings and drops control characters. Returns `null` for empty input.
 * Reviews are stored as plain text; a storefront must escape them when it renders them.
 */
export function cleanText(value: string | null | undefined, maxLength: number, field: string): string | null {
    if (value == null) {
        return null;
    }
    // eslint-disable-next-line no-control-regex
    const text = value.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
    if (!text) {
        return null;
    }
    if (text.length > maxLength) {
        throw new UserInputError(`The ${field} must be at most ${maxLength} characters.`);
    }
    return text;
}

export function assertRating(rating: unknown): number {
    if (typeof rating !== 'number' || !Number.isInteger(rating) || rating < REVIEW_RATING_MIN || rating > REVIEW_RATING_MAX) {
        throw new UserInputError(`The rating must be a whole number from ${REVIEW_RATING_MIN} to ${REVIEW_RATING_MAX}.`);
    }
    return rating;
}
