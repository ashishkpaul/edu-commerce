import { UserInputError } from "@vendure/core";
import { describe, expect, it } from "vitest";

import {
  normalizeContactPhone,
  validatePickupCoordinates,
  validatePickupProfileInput,
} from "../../logistics/pickup-profile.validation";

const valid = {
  contactName: "  Geetu   Sharma ",
  contactPhone: "98765 43210",
  addressLine1: " 12, MG Road ",
  addressLine2: "   ",
  landmark: "Near metro",
  city: "Bengaluru",
  district: "Bengaluru Urban",
  stateCode: "ka",
  postalCode: "560001",
};

describe("pickup profile validation (ADR-017 §3)", () => {
  it("normalises whitespace, state code and phone; blank optional fields become null", () => {
    const out = validatePickupProfileInput(valid);
    expect(out.contactName).toBe("Geetu Sharma");
    expect(out.contactPhone).toBe("+919876543210");
    expect(out.addressLine1).toBe("12, MG Road");
    expect(out.addressLine2).toBeNull();
    expect(out.stateCode).toBe("KA");
  });

  it.each(["000001", "56001", "5600011", "ABC123", " 5600 01"])(
    "rejects invalid pincode %s",
    (postalCode) => {
      expect(() =>
        validatePickupProfileInput({ ...valid, postalCode }),
      ).toThrow(UserInputError);
    },
  );

  it("rejects missing required fields and control characters", () => {
    expect(() => validatePickupProfileInput({ ...valid, city: "   " })).toThrow(
      /City is required/,
    );
    expect(() =>
      validatePickupProfileInput({ ...valid, addressLine1: "a\u0000b" }),
    ).toThrow(/invalid characters/);
    expect(() =>
      validatePickupProfileInput({ ...valid, contactName: "x".repeat(121) }),
    ).toThrow(/at most 120/);
  });

  it("accepts Indian mobile and E.164, rejects the rest without echoing the number", () => {
    expect(normalizeContactPhone("+91 98765-43210")).toBe("+919876543210");
    expect(normalizeContactPhone("+14155552671")).toBe("+14155552671");
    for (const bad of ["12345", "5876543210", "00919876543210", "abcdefg"]) {
      try {
        normalizeContactPhone(bad);
        throw new Error("expected rejection");
      } catch (err) {
        expect(err).toBeInstanceOf(UserInputError);
        expect((err as Error).message).not.toContain(bad);
      }
    }
  });

  it("validates coordinates and rejects the empty 0,0 reading", () => {
    expect(
      validatePickupCoordinates({
        latitude: 12.97,
        longitude: 77.59,
        accuracyM: 8,
      }),
    ).toEqual({
      latitude: 12.97,
      longitude: 77.59,
      accuracyM: 8,
    });
    expect(() =>
      validatePickupCoordinates({ latitude: 91, longitude: 0 }),
    ).toThrow(/Latitude/);
    expect(() =>
      validatePickupCoordinates({ latitude: 10, longitude: 181 }),
    ).toThrow(/Longitude/);
    expect(() =>
      validatePickupCoordinates({ latitude: 0, longitude: 0 }),
    ).toThrow(/empty location/);
    expect(() =>
      validatePickupCoordinates({ latitude: 10, longitude: 10, accuracyM: -1 }),
    ).toThrow(/Accuracy/);
  });
});
