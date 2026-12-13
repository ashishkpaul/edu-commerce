import { Args, Mutation, Resolver } from '@nestjs/graphql';
import {
    Allow,
    ChannelService,
    Ctx,
    ForbiddenError,
    Order,
    OrderService,
    Permission,
    RequestContext,
} from '@vendure/core';

import {
    RAZORPAY_MARKETPLACE_PAYMENT_HANDLER_CODE,
    RAZORPAY_SELLER_PAYMENT_HANDLER_CODE,
} from '../../constants';
import { RazorpayCheckoutService } from '../../services/razorpay-checkout.service';
import {
    PaymentPurpose,
    RazorpayGatewayOrderResult,
    VerifyRazorpayPaymentInput,
} from '../../types';

@Resolver()
export class RazorpayShopResolver {
    constructor(
        private readonly checkoutService: RazorpayCheckoutService,
        private readonly channelService: ChannelService,
        private readonly orderService: OrderService,
    ) {}

    @Allow(Permission.Authenticated)
    @Mutation()
    async createRazorpayGatewayOrder(
        @Ctx() ctx: RequestContext,
        @Args('orderCode') orderCode?: string | null,
        @Args('idempotencyKey') idempotencyKey?: string | null,
    ): Promise<RazorpayGatewayOrderResult> {
        return this.checkoutService.createGatewayOrder(ctx, {
            orderCode,
            idempotencyKey,
        });
    }

    @Allow(Permission.Authenticated)
    @Mutation()
    async verifyRazorpayPayment(
        @Ctx() ctx: RequestContext,
        @Args('input') input: VerifyRazorpayPaymentInput,
    ): Promise<{
        success: boolean;
        orderCode: string;
        orderState: string;
        transactionId?: string | null;
        message?: string | null;
    }> {
        if (!ctx.activeUserId) {
            throw new ForbiddenError();
        }

        const order = await this.checkoutService.assertMarketplaceCheckoutOrderValid(
            ctx,
            input.orderCode,
        );

        const defaultChannel = await this.channelService.getDefaultChannel(ctx);
        const expectedPurpose =
            String(ctx.channelId) === String(defaultChannel.id)
                ? PaymentPurpose.MARKETPLACE_AGGREGATE
                : PaymentPurpose.SELLER_DIRECT;

        const methodCode =
            expectedPurpose === PaymentPurpose.MARKETPLACE_AGGREGATE
                ? RAZORPAY_MARKETPLACE_PAYMENT_HANDLER_CODE
                : RAZORPAY_SELLER_PAYMENT_HANDLER_CODE;

        // P7: Routes through Vendure OrderService.addPaymentToOrder so browser
        // verification and webhook settlement share the single PaymentMethodHandler path.
        const result = await this.orderService.addPaymentToOrder(ctx, order.id, {
            method: methodCode,
            metadata: {
                razorpayOrderId: input.razorpayOrderId,
                razorpayPaymentId: input.razorpayPaymentId,
                razorpaySignature: input.razorpaySignature,
            },
        });

        if (result instanceof Order) {
            const settled = (result.payments ?? []).find(
                p => p.state === 'Settled' && p.transactionId === input.razorpayPaymentId,
            );
            return {
                success: true,
                orderCode: result.code,
                orderState: result.state,
                transactionId: settled?.transactionId ?? input.razorpayPaymentId,
                message: null,
            };
        }

        return {
            success: false,
            orderCode: order.code,
            orderState: order.state,
            transactionId: null,
            message: result.message,
        };
    }
}
