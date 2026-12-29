/**
 * How strong the proof behind a `Delivered` Fulfillment is (ADR-017 section 5).
 * `Delivered` stays a workflow state; each lane is honest about its evidence.
 */
export enum DeliveryEvidenceLevel {
    /** The seller recorded it (the manual lane). */
    SELLER_REPORTED = 'SELLER_REPORTED',
    /** A courier's signed status says delivered. */
    CARRIER_REPORTED = 'CARRIER_REPORTED',
    /** Handover code entered by the buyer and/or photo proof, with a proximity check (the local hub). */
    VERIFIED_HANDOVER = 'VERIFIED_HANDOVER',
    /** A Super Admin resolved a dispute (audited). Not proof of handover and never review-eligible. */
    ADMIN_OVERRIDE = 'ADMIN_OVERRIDE',
}
