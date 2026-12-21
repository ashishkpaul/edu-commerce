'use server';

import {setCurrencyCookie} from '@/features/currency/currency';
import {assertCurrencyAvailable} from '@/features/currency/resolve-currency';
import {getActiveChannel} from '@/platform/vendure/channel';
import {updateTag} from 'next/cache';

export async function switchCurrency(currencyCode: string) {
    const channel = await getActiveChannel();
    assertCurrencyAvailable(channel, currencyCode);

    await setCurrencyCookie(currencyCode);

    updateTag('products');
    updateTag('collection');
    updateTag('cart');
    updateTag('active-order');
}
