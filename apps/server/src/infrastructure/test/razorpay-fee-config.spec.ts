import { describe, expect, it } from 'vitest';

import { FeeMode } from '../../plugins/razorpay-commerce/types';
import { resolveRazorpayFeeConfig } from '../razorpay-fee-config';

const prod = { isDev: false };
const dev = { isDev: true };

describe('resolveRazorpayFeeConfig', () => {
    it('defaults to SHADOW and 500 paise, warning outside dev only', () => {
        const inProd = resolveRazorpayFeeConfig({}, prod);
        expect(inProd).toMatchObject({ feeMode: FeeMode.SHADOW, perOrderFeeMinorUnits: 500, amountIsExplicit: false });
        expect(inProd.warnings.join(' ')).toMatch(/RAZORPAY_PER_ORDER_FEE_PAISE is not set/);

        expect(resolveRazorpayFeeConfig({}, dev).warnings).toEqual([]);
    });

    it('treats blank values as unset, not zero', () => {
        const result = resolveRazorpayFeeConfig(
            { RAZORPAY_PER_ORDER_FEE_MODE: '', RAZORPAY_PER_ORDER_FEE_PAISE: '' },
            dev,
        );
        expect(result.perOrderFeeMinorUnits).toBe(500);
        expect(result.feeMode).toBe(FeeMode.SHADOW);
    });

    it('rejects an amount that is set but not a whole non-negative number', () => {
        for (const bad of ['   ', '-5', '5.5', 'abc', '1e3', '99999999999999999999']) {
            expect(() => resolveRazorpayFeeConfig({ RAZORPAY_PER_ORDER_FEE_PAISE: bad }, dev)).toThrow(
                /RAZORPAY_PER_ORDER_FEE_PAISE must be a whole number/,
            );
        }
    });

    it('accepts an explicit amount, including zero, with no amount warning', () => {
        const result = resolveRazorpayFeeConfig({ RAZORPAY_PER_ORDER_FEE_PAISE: ' 750 ' }, prod);
        expect(result).toMatchObject({ perOrderFeeMinorUnits: 750, amountIsExplicit: true, warnings: [] });
        expect(resolveRazorpayFeeConfig({ RAZORPAY_PER_ORDER_FEE_PAISE: '0' }, prod).perOrderFeeMinorUnits).toBe(0);
    });

    it('accepts NETTED only with an explicit amount', () => {
        expect(() => resolveRazorpayFeeConfig({ RAZORPAY_PER_ORDER_FEE_MODE: 'NETTED' }, dev)).toThrow(
            /NETTED requires RAZORPAY_PER_ORDER_FEE_PAISE/,
        );
        const result = resolveRazorpayFeeConfig(
            { RAZORPAY_PER_ORDER_FEE_MODE: 'netted', RAZORPAY_PER_ORDER_FEE_PAISE: '500' },
            prod,
        );
        expect(result).toMatchObject({ feeMode: FeeMode.NETTED, perOrderFeeMinorUnits: 500 });
    });

    it('falls back to SHADOW with a warning for an unrecognised mode', () => {
        const result = resolveRazorpayFeeConfig(
            { RAZORPAY_PER_ORDER_FEE_MODE: 'NETED', RAZORPAY_PER_ORDER_FEE_PAISE: '500' },
            prod,
        );
        expect(result.feeMode).toBe(FeeMode.SHADOW);
        expect(result.warnings.join(' ')).toMatch(/not SHADOW or NETTED/);
    });
});
