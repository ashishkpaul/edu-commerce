import { UserInputError } from "@vendure/core";

export interface PickupProfileInput {
  contactName: string;
  contactPhone: string;
  addressLine1: string;
  addressLine2?: string | null;
  landmark?: string | null;
  city: string;
  district: string;
  stateCode: string;
  postalCode: string;
}

export interface NormalizedPickupProfileFields {
  contactName: string;
  contactPhone: string;
  addressLine1: string;
  addressLine2: string | null;
  landmark: string | null;
  city: string;
  district: string;
  stateCode: string;
  postalCode: string;
}

/** The fields that locate the pickup point; changing any of them invalidates captured coordinates. */
export const PICKUP_ADDRESS_FIELDS = [
  "addressLine1",
  "addressLine2",
  "landmark",
  "city",
  "district",
  "stateCode",
  "postalCode",
] as const;

// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const INDIA_PINCODE = /^[1-9][0-9]{5}$/;
const STATE_CODE = /^[A-Z]{2,3}$/;
const INDIA_MOBILE = /^[6-9][0-9]{9}$/;
const E164 = /^\+[1-9][0-9]{9,14}$/;

function required(
  label: string,
  value: string | null | undefined,
  maxLength: number,
): string {
  const trimmed = (value ?? "").trim().replace(/\s+/g, " ");
  if (!trimmed) {
    throw new UserInputError(`${label} is required.`);
  }
  return bounded(label, trimmed, maxLength);
}

function optional(
  label: string,
  value: string | null | undefined,
  maxLength: number,
): string | null {
  const trimmed = (value ?? "").trim().replace(/\s+/g, " ");
  return trimmed ? bounded(label, trimmed, maxLength) : null;
}

function bounded(label: string, value: string, maxLength: number): string {
  if (CONTROL_CHARS.test(value)) {
    throw new UserInputError(`${label} contains invalid characters.`);
  }
  if (value.length > maxLength) {
    throw new UserInputError(
      `${label} must be at most ${maxLength} characters.`,
    );
  }
  return value;
}

/**
 * Normalise to E.164. A bare 10-digit Indian mobile number becomes +91XXXXXXXXXX;
 * any other number must already carry a country code with a leading "+".
 * Error messages never echo the submitted number (ADR-017 §3 minimisation).
 */
export function normalizeContactPhone(raw: string | null | undefined): string {
  const compact = (raw ?? "").replace(/[\s\-().]/g, "");
  if (!compact) {
    throw new UserInputError("Contact phone is required.");
  }
  if (INDIA_MOBILE.test(compact)) {
    return `+91${compact}`;
  }
  if (E164.test(compact)) {
    return compact;
  }
  throw new UserInputError(
    'Contact phone must be a 10-digit Indian mobile number or an international number starting with "+".',
  );
}

export function validatePickupProfileInput(
  input: PickupProfileInput,
): NormalizedPickupProfileFields {
  const postalCode = (input.postalCode ?? "").trim();
  if (!INDIA_PINCODE.test(postalCode)) {
    throw new UserInputError(
      "Postal code must be a 6-digit Indian pincode that does not start with 0.",
    );
  }
  const stateCode = (input.stateCode ?? "").trim().toUpperCase();
  if (!STATE_CODE.test(stateCode)) {
    throw new UserInputError(
      "State code must be 2 or 3 letters (for example KA).",
    );
  }
  return {
    contactName: required("Contact name", input.contactName, 120),
    contactPhone: normalizeContactPhone(input.contactPhone),
    addressLine1: required("Address line 1", input.addressLine1, 200),
    addressLine2: optional("Address line 2", input.addressLine2, 200),
    landmark: optional("Landmark", input.landmark, 200),
    city: required("City", input.city, 100),
    district: required("District", input.district, 100),
    stateCode,
    postalCode,
  };
}

export interface PickupCoordinatesInput {
  latitude: number;
  longitude: number;
  accuracyM?: number | null;
}

export function validatePickupCoordinates(input: PickupCoordinatesInput): {
  latitude: number;
  longitude: number;
  accuracyM: number | null;
} {
  const { latitude, longitude } = input;
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) {
    throw new UserInputError("Latitude must be between -90 and 90.");
  }
  if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    throw new UserInputError("Longitude must be between -180 and 180.");
  }
  // 0,0 is the classic "no fix" value from a failed geolocation read.
  if (latitude === 0 && longitude === 0) {
    throw new UserInputError(
      "Coordinates look like an empty location reading; capture the point again.",
    );
  }
  const accuracy = input.accuracyM ?? null;
  if (
    accuracy !== null &&
    (!Number.isFinite(accuracy) || accuracy < 0 || accuracy > 100_000)
  ) {
    throw new UserInputError(
      "Accuracy must be a non-negative number of metres.",
    );
  }
  return { latitude, longitude, accuracyM: accuracy };
}
