import { describe, expect, it } from 'vitest';

import { istDayKey, istMonthKey } from '../allowance/ist-calendar';

describe('Asia/Kolkata day and month keys (ADR-005)', () => {
    it('the day changes at 18:30 UTC, which is midnight in India', () => {
        expect(istDayKey(new Date('2026-12-16T18:29:59.999Z'))).toBe('2026-12-16');
        expect(istDayKey(new Date('2026-12-16T18:30:00.000Z'))).toBe('2026-12-17');
    });

    it('early morning in India is still the previous UTC day', () => {
        expect(istDayKey(new Date('2026-12-16T00:10:00Z'))).toBe('2026-12-16');
        expect(istDayKey(new Date('2026-12-15T20:00:00Z'))).toBe('2026-12-16');
    });

    it('the month changes at the Indian midnight of the first', () => {
        expect(istMonthKey(new Date('2026-12-31T18:29:00Z'))).toBe('2026-12');
        expect(istMonthKey(new Date('2026-12-31T18:30:00Z'))).toBe('2027-01');
        expect(istDayKey(new Date('2026-12-31T18:30:00Z'))).toBe('2027-01-01');
    });
});
