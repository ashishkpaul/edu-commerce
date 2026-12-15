import { ReviewState } from './review.types';

/**
 * Allowed moderation moves (PLUGIN-ROADMAP R4):
 * `PENDING -> APPROVED | REJECTED`, plus `REPORTED` for a buyer-reported approved review.
 * A moderator can still reject an approved review, clear a report, or reverse a rejection.
 */
const TRANSITIONS: Readonly<Record<ReviewState, readonly ReviewState[]>> = {
    [ReviewState.PENDING]: [ReviewState.APPROVED, ReviewState.REJECTED],
    [ReviewState.APPROVED]: [ReviewState.REJECTED, ReviewState.REPORTED],
    [ReviewState.REPORTED]: [ReviewState.APPROVED, ReviewState.REJECTED],
    [ReviewState.REJECTED]: [ReviewState.APPROVED],
};

export function canTransition(from: ReviewState, to: ReviewState): boolean {
    return TRANSITIONS[from]?.includes(to) ?? false;
}

/** Only an approved review is public and counts towards the rating. A reported one is hidden until decided. */
export function isPublic(state: ReviewState): boolean {
    return state === ReviewState.APPROVED;
}

/**
 * The author can edit a review that is waiting or live. An edit always sends it back to `PENDING`,
 * so a review cannot be approved and then swapped for different content. A rejected or reported
 * review is not editable; the author can delete it.
 */
export function isEditableByAuthor(state: ReviewState): boolean {
    return state === ReviewState.PENDING || state === ReviewState.APPROVED;
}
