import { DEFAULT_PER_ORDER_FEE_PAISE } from '../plugins/razorpay-commerce/constants';
import { FeeMode } from '../plugins/razorpay-commerce/types';

export interface RazorpayFeeConfig {
    feeMode: FeeMode;
    perOrderFeeMinorUnits: number;
    /** True when `RAZORPAY_PER_ORDER_FEE_PAISE` was set to a valid value. */
    amountIsExplicit: boolean;
    /** Messages for the operator log. Never contain secrets. */
    warnings: string[];
}

export interface RazorpayFeeEnv {
    RAZORPAY_PER_ORDER_FEE_MODE?: string;
    RAZORPAY_PER_ORDER_FEE_PAISE?: string;
}

/**
 * Resolves the ADR-014 per-order fee settings from the environment.
 *
 * - Mode: unset or blank means SHADOW (recorded, never charged). `SHADOW` and `NETTED` are accepted
 *   (case-insensitive). Any other value falls back to SHADOW with a warning: the fail-safe is the
 *   mode that moves no money, and a typo must not stop a server that is already running.
 * - Amount: a whole number of paise, zero or more. A value that is set but is not one (blank
 *   spaces, a decimal, a negative, text) throws in every environment instead of being coerced.
 *   Unset means the 500-paise default, with a warning outside dev.
 * - NETTED deducts the fee from seller settlements, so it must never run on an implied default:
 *   NETTED without an explicit amount throws.
 *
 * Takes the environment as an argument so plugin runtime code never reads `process.env`.
 */
export function resolveRazorpayFeeConfig(
    env: RazorpayFeeEnv,
    options: { isDev: boolean },
): RazorpayFeeConfig {
    const warnings: string[] = [];

    const modeRaw = (env.RAZORPAY_PER_ORDER_FEE_MODE ?? '').trim().toUpperCase();
    let feeMode = FeeMode.SHADOW;
    if (modeRaw === FeeMode.NETTED) {
        feeMode = FeeMode.NETTED;
    } else if (modeRaw !== '' && modeRaw !== FeeMode.SHADOW) {
        warnings.push(
            `RAZORPAY_PER_ORDER_FEE_MODE is not SHADOW or NETTED; using SHADOW (fee recorded, not charged).`,
        );
    }

    const amountRaw = env.RAZORPAY_PER_ORDER_FEE_PAISE;
    const amountIsSet = amountRaw !== undefined && amountRaw !== '';
    let perOrderFeeMinorUnits = DEFAULT_PER_ORDER_FEE_PAISE;
    if (amountIsSet) {
        const trimmed = amountRaw.trim();
        const parsed = Number(trimmed);
        if (!/^\d+$/.test(trimmed) || !Number.isSafeInteger(parsed)) {
            throw new Error(
                'RAZORPAY_PER_ORDER_FEE_PAISE must be a whole number of paise, zero or more (for example 500).',
            );
        }
        perOrderFeeMinorUnits = parsed;
    }

    if (feeMode === FeeMode.NETTED && !amountIsSet) {
        throw new Error(
            'RAZORPAY_PER_ORDER_FEE_MODE=NETTED requires RAZORPAY_PER_ORDER_FEE_PAISE to be set explicitly.',
        );
    }
    if (!amountIsSet && !options.isDev) {
        warnings.push(
            `RAZORPAY_PER_ORDER_FEE_PAISE is not set; using the default of ${DEFAULT_PER_ORDER_FEE_PAISE} paise (fee mode ${feeMode}).`,
        );
    }

    return { feeMode, perOrderFeeMinorUnits, amountIsExplicit: amountIsSet, warnings };
}
