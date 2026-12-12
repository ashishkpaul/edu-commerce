import { Logger, ScheduledTask } from "@vendure/core";

import { SellerCategoryService } from "../catalogue/seller-category.service";
import { SellerProvisioningService } from "../onboarding/seller-provisioning.service";

const loggerCtx = "SellerCategoryReconcileTask";

/**
 * Nightly safety net for ADR-012 §5: pushes Facet values and Collections added to the platform
 * catalogue after a seller was categorised into that seller's Channel. Runs once per cluster
 * (Vendure's scheduler uses a DB lock), never overlaps itself, and is additive only.
 */
export const reconcileSellerCategoriesScheduledTask = new ScheduledTask({
  id: "seller-marketplace-reconcile-seller-categories",
  description:
    "Re-applies active seller categories (Facets and Collections) to seller Channels",
  schedule: "30 2 * * *",
  timeout: 10 * 60_000,
  preventOverlap: true,
  execute: async ({ injector }) => {
    const provisioning = injector.get(SellerProvisioningService);
    const categories = injector.get(SellerCategoryService);
    const ctx = await provisioning.createSystemContext();
    const result = await categories.reconcileAllSellerChannels(ctx);
    Logger.info(
      `Seller category reconcile: scanned=${result.scanned} synced=${result.synced} skipped=${result.skipped} failed=${result.failed}`,
      loggerCtx,
    );
    return result;
  },
});
