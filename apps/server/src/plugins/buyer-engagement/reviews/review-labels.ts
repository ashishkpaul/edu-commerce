import { POSTPAID_REVIEW_LABEL, VERIFIED_PURCHASE_LABEL } from '../constants';
import { ReviewEvidenceKind } from './review.types';

/** The buyer-facing label for how a review was verified. Postpaid never gets "Verified Purchase" (ADR-004). */
export function verificationLabelFor(kind: ReviewEvidenceKind): string {
    return kind === ReviewEvidenceKind.VERIFIED_PURCHASE ? VERIFIED_PURCHASE_LABEL : POSTPAID_REVIEW_LABEL;
}

/** "Asha Kulkarni" becomes "Asha K." so a public review shows no full name. */
export function displayNameFor(firstName?: string | null, lastName?: string | null, fallback = 'Verified buyer'): string {
    const first = (firstName ?? '').trim();
    const lastInitial = (lastName ?? '').trim().charAt(0).toUpperCase();
    if (!first) {
        return fallback;
    }
    return lastInitial ? `${first} ${lastInitial}.` : first;
}
