import { UserInputError } from '@vendure/core';

/** The free allowance for today or this month is used up. A new meeting is denied, never converted to paid (ADR-005). */
export class BbbAllowanceExhaustedError extends UserInputError {
    constructor() {
        super('The free room allowance is used up for now. Try again after it resets.');
    }
}

/** No BBB server is enabled, so a meeting cannot be placed. */
export class BbbNoServerAvailableError extends UserInputError {
    constructor() {
        super('Live sessions are not available right now. Please try again later.');
    }
}
