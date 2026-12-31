import type { SimpleGraphQLClient } from '@vendure/testing';
import gql from 'graphql-tag';

/**
 * Test-only. Points the ShippingMethod(s) used by an Order's shipping lines at a fulfilment handler, through the
 * Admin API (`updateShippingMethod`, Dashboard "Fulfillment handler" dropdown), as an operator would. Nothing about
 * pricing, checkers or calculators is touched: only the handler code changes. Returns the ids it changed.
 *
 * The ADR-017 section 8 guard reads the method's handler when the seller creates the Fulfillment, so the same paid
 * Order can be refused, then accepted, then refused again by flipping this.
 */
export async function setOrderShippingHandler(
    superAdmin: SimpleGraphQLClient,
    sellerAdmin: SimpleGraphQLClient,
    orderId: string,
    handlerCode: string,
): Promise<string[]> {
    const read = await sellerAdmin.query(
        gql`
            query ($id: ID!) {
                order(id: $id) {
                    shippingLines { shippingMethod { id translations { id languageCode name description } } }
                }
            }
        `,
        { id: orderId },
    );
    type Method = { id: string; translations: Array<{ id: string; languageCode: string; name: string; description: string }> };
    const methods = new Map<string, Method>();
    for (const l of read.order.shippingLines as Array<{ shippingMethod: Method }>) methods.set(l.shippingMethod.id, l.shippingMethod);
    const ids = Array.from(methods.keys());
    for (const id of ids) {
        const res = await superAdmin.query(
            gql`
                mutation ($input: UpdateShippingMethodInput!) {
                    updateShippingMethod(input: $input) { id fulfillmentHandlerCode }
                }
            `,
            {
                input: {
                    id,
                    fulfillmentHandler: handlerCode,
                    // Vendure requires translations on update: resend the existing ones unchanged.
                    translations: methods.get(id)!.translations.map(t => ({ id: t.id, languageCode: t.languageCode, name: t.name, description: t.description })),
                },
            },
        );
        if (res.updateShippingMethod.fulfillmentHandlerCode !== handlerCode) {
            throw new Error(`Shipping method ${id} did not take handler ${handlerCode}`);
        }
    }
    return ids;
}
