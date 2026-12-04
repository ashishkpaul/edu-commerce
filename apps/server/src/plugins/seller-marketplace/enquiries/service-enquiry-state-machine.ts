import { Injectable } from '@nestjs/common';
import { UserInputError } from '@vendure/core';

import { ServiceEnquiryStatus } from '../catalogue/service-classification';

const ALLOWED_TRANSITIONS: Record<ServiceEnquiryStatus, ReadonlySet<ServiceEnquiryStatus>> = {
    [ServiceEnquiryStatus.NEW]: new Set([
        ServiceEnquiryStatus.ACKNOWLEDGED,
        ServiceEnquiryStatus.CONTACTED,
        ServiceEnquiryStatus.CLOSED,
    ]),
    [ServiceEnquiryStatus.ACKNOWLEDGED]: new Set([
        ServiceEnquiryStatus.CONTACTED,
        ServiceEnquiryStatus.CONVERTED,
        ServiceEnquiryStatus.CLOSED,
        ServiceEnquiryStatus.COMPLETION_REPORTED,
    ]),
    [ServiceEnquiryStatus.CONTACTED]: new Set([
        ServiceEnquiryStatus.CONVERTED,
        ServiceEnquiryStatus.CLOSED,
        ServiceEnquiryStatus.COMPLETION_REPORTED,
    ]),
    [ServiceEnquiryStatus.CONVERTED]: new Set([
        ServiceEnquiryStatus.COMPLETION_REPORTED,
        ServiceEnquiryStatus.CLOSED,
    ]),
    [ServiceEnquiryStatus.CLOSED]: new Set(),
    [ServiceEnquiryStatus.COMPLETION_REPORTED]: new Set([
        ServiceEnquiryStatus.BUYER_DISPUTED,
        ServiceEnquiryStatus.CLOSED,
        ServiceEnquiryStatus.REVIEW_ELIGIBLE,
        ServiceEnquiryStatus.UNDER_REVIEW,
    ]),
    [ServiceEnquiryStatus.BUYER_CONFIRMED]: new Set([ServiceEnquiryStatus.REVIEW_ELIGIBLE]),
    [ServiceEnquiryStatus.BUYER_DISPUTED]: new Set([
        ServiceEnquiryStatus.UNDER_REVIEW,
        ServiceEnquiryStatus.REVIEW_ELIGIBLE,
        ServiceEnquiryStatus.CLOSED,
    ]),
    [ServiceEnquiryStatus.UNDER_REVIEW]: new Set([
        ServiceEnquiryStatus.REVIEW_ELIGIBLE,
        ServiceEnquiryStatus.CLOSED,
    ]),
    [ServiceEnquiryStatus.REVIEW_ELIGIBLE]: new Set([
        ServiceEnquiryStatus.REVIEW_SUBMITTED,
        ServiceEnquiryStatus.CLOSED,
    ]),
    [ServiceEnquiryStatus.REVIEW_SUBMITTED]: new Set(),
};

@Injectable()
export class ServiceEnquiryStateMachine {
    canTransition(from: ServiceEnquiryStatus, to: ServiceEnquiryStatus): boolean {
        return ALLOWED_TRANSITIONS[from]?.has(to) ?? false;
    }

    assertTransition(from: ServiceEnquiryStatus, to: ServiceEnquiryStatus): void {
        if (!this.canTransition(from, to)) {
            throw new UserInputError(
                `Invalid ServiceEnquiry status transition from ${from} to ${to}.`,
            );
        }
    }
}
