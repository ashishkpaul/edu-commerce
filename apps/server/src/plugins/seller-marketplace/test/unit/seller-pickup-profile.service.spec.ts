import {
  Channel,
  RequestContext,
  Seller,
  StockLocation,
  UserInputError,
  VendureEntity,
} from "@vendure/core";
import {
  DataSource,
  getMetadataArgsStorage,
  PrimaryGeneratedColumn,
} from "typeorm";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { SellerCategoryService } from "../../catalogue/seller-category.service";
import { SellerStatus } from "../../catalogue/service-classification";
import { SellerCategory } from "../../entities/seller-category.entity";
import { SellerLifecycleAudit } from "../../entities/seller-lifecycle-audit.entity";
import { SellerPickupProfile } from "../../entities/seller-pickup-profile.entity";
import { SellerPickupProfileService } from "../../logistics/seller-pickup-profile.service";
import { SellerReadinessPolicy } from "../../onboarding/seller-readiness.policy";
import { resolveSellerMarketplaceOptions } from "../../seller-marketplace.options";

const input = {
  contactName: "Geetu Sharma",
  contactPhone: "9876543210",
  addressLine1: "12 MG Road",
  city: "Bengaluru",
  district: "Bengaluru Urban",
  stateCode: "KA",
  postalCode: "560001",
};

describe("SellerPickupProfileService (ADR-017 §3, DEC-065)", () => {
  let dataSource: DataSource;
  let seller: Seller;
  let sellerStore: {
    update: ReturnType<typeof vi.fn>;
    findOne: ReturnType<typeof vi.fn>;
  };
  let locations: StockLocation[];
  let service: SellerPickupProfileService;
  const ctx = new RequestContext({
    apiType: "admin",
    channel: new Channel({ id: 5, code: "seller-5", sellerId: 50 }),
    authorizedAsOwnerOnly: false,
    isAuthorized: true,
    session: undefined,
  });

  beforeAll(() => {
    const hasId = getMetadataArgsStorage().columns.some(
      (c) => c.target === VendureEntity && c.propertyName === "id",
    );
    if (!hasId) {
      PrimaryGeneratedColumn("increment")(VendureEntity.prototype, "id");
    }
  });

  beforeEach(async () => {
    dataSource = new DataSource({
      type: "better-sqlite3",
      database: ":memory:",
      entities: [SellerPickupProfile, SellerLifecycleAudit],
      synchronize: true,
    });
    await dataSource.initialize();

    seller = new Seller({
      id: 50,
      name: "Geetu Academy",
      customFields: { status: SellerStatus.ACTIVE },
    });
    locations = [new StockLocation({ id: 7, name: "Geetu — Default Stock" })];
    sellerStore = {
      findOne: vi.fn(async () => seller),
      update: vi.fn(async (_where: any, patch: any) => {
        seller.customFields = patch.customFields;
      }),
    };
    const overrides: Record<string, any> = {
      Seller: sellerStore,
      Channel: {
        findOne: vi.fn(
          async () => new Channel({ id: 5, code: "seller-5", sellerId: 50 }),
        ),
      },
      StockLocation: { find: vi.fn(async () => locations) },
    };
    const connection = {
      rawConnection: dataSource,
      getRepository: (ctxOrEntity: any, maybeEntity?: any) => {
        const entity = maybeEntity ?? ctxOrEntity;
        return (
          overrides[entity?.name] ??
          (
            (ctxOrEntity as any)?.__txManager ?? dataSource.manager
          ).getRepository(entity)
        );
      },
      withTransaction: async (c: any, fn: (txCtx: any) => Promise<any>) =>
        dataSource.transaction(async (manager) =>
          fn(Object.assign(Object.create(c ?? {}), { __txManager: manager })),
        ),
    } as any;
    service = new SellerPickupProfileService(connection, {
      resolveActorAdministrator: vi.fn(async () => ({ id: 3 })),
    } as any);
  });

  afterEach(async () => {
    await dataSource?.destroy();
    vi.restoreAllMocks();
  });

  it("creates the profile linked to the seller StockLocation and derives shipFromPostalCode", async () => {
    const saved = await service.upsertForSeller(ctx, 50, input);
    expect(Number(saved.stockLocationId)).toBe(7);
    expect(saved.contactPhone).toBe("+919876543210");
    expect(seller.customFields?.shipFromPostalCode).toBe("560001");
    expect(seller.customFields?.shippingConfiguredAt).toBeInstanceOf(Date);
    expect(service.isComplete(saved)).toBe(true);

    // The existing readiness policy now unlocks physical goods once payments are ready.
    seller.customFields = {
      ...seller.customFields,
      emailVerified: true,
      testIntegrationVerified: true,
    };
    expect(
      new SellerReadinessPolicy().evaluate(seller).canListPhysicalGoods,
    ).toBe(true);
  });

  it("is idempotent per seller: a second save updates in place and keeps shippingConfiguredAt", async () => {
    await service.upsertForSeller(ctx, 50, input);
    const firstConfiguredAt = seller.customFields?.shippingConfiguredAt;
    await service.upsertForSeller(ctx, 50, { ...input, postalCode: "560002" });
    expect(await dataSource.getRepository(SellerPickupProfile).count()).toBe(1);
    expect(seller.customFields?.shipFromPostalCode).toBe("560002");
    expect(seller.customFields?.shippingConfiguredAt).toBe(firstConfiguredAt);
  });

  it("clears captured coordinates when the address changes but keeps them for contact-only edits", async () => {
    await service.upsertForSeller(ctx, 50, input);
    await service.setCoordinates(ctx, 50, {
      latitude: 12.97,
      longitude: 77.59,
      accuracyM: 9,
    });
    let profile = (await service.getForSeller(ctx, 50))!;
    expect(profile.coordinateSource).toBe("SELLER_GPS");

    await service.upsertForSeller(ctx, 50, {
      ...input,
      contactName: "Geetu S",
    });
    profile = (await service.getForSeller(ctx, 50))!;
    expect(profile.latitude).toBe(12.97);

    await service.upsertForSeller(ctx, 50, {
      ...input,
      contactName: "Geetu S",
      addressLine1: "99 Brigade Rd",
    });
    profile = (await service.getForSeller(ctx, 50))!;
    expect(profile.latitude).toBeNull();
    expect(profile.coordinateSource).toBeNull();
  });

  it("refuses coordinates before an address exists, and invalid coordinates", async () => {
    await expect(
      service.setCoordinates(ctx, 50, { latitude: 12, longitude: 77 }),
    ).rejects.toThrow(/Save the pickup address/);
    await service.upsertForSeller(ctx, 50, input);
    await expect(
      service.setCoordinates(ctx, 50, { latitude: 0, longitude: 0 }),
    ).rejects.toThrow(UserInputError);
  });

  it("refuses to guess when the Channel has no or several stock locations", async () => {
    locations = [];
    await expect(service.upsertForSeller(ctx, 50, input)).rejects.toThrow(
      /no stock location/,
    );
    locations = [new StockLocation({ id: 7 }), new StockLocation({ id: 8 })];
    await expect(service.upsertForSeller(ctx, 50, input)).rejects.toThrow(
      /more than one stock location/,
    );
    expect(await dataSource.getRepository(SellerPickupProfile).count()).toBe(0);
  });

  it("blocks suspended sellers and non-seller Channels", async () => {
    seller.customFields = { status: SellerStatus.SUSPENDED };
    await expect(service.upsertForSeller(ctx, 50, input)).rejects.toThrow(
      /suspended or rejected/,
    );
    const defaultCtx = new RequestContext({
      apiType: "admin",
      channel: new Channel({
        id: 1,
        code: "__default_channel__",
        sellerId: 1,
      }),
      authorizedAsOwnerOnly: false,
      isAuthorized: true,
      session: undefined,
    });
    await expect(
      service.resolveSellerForActiveChannel(defaultCtx),
    ).rejects.toThrow(/seller Channel/);
  });

  it("audit rows record changed field names only, never address or phone values", async () => {
    await service.upsertForSeller(ctx, 50, input);
    await service.upsertForSeller(ctx, 50, {
      ...input,
      contactPhone: "9123456780",
    });
    const audits = await dataSource
      .getRepository(SellerLifecycleAudit)
      .find({ order: { id: "ASC" } });
    expect(audits).toHaveLength(2);
    expect(audits[1].metadata).toEqual({ changedFields: ["contactPhone"] });
    const dump = JSON.stringify(audits);
    expect(dump).not.toContain("9123456780");
    expect(dump).not.toContain("MG Road");
  });
});

describe("SellerCategoryService.reconcileAllSellerChannels (ADR-012 §5)", () => {
  it("re-applies active categories per seller Channel, skips empty/unknown, isolates failures", async () => {
    const mkChannel = (id: number, codes: string[] | null) =>
      new Channel({
        id,
        code: `c${id}`,
        sellerId: id * 10,
        seller: new Seller({
          id: id * 10,
          name: `S${id}`,
          customFields: { categoryCodes: codes },
        }),
      });
    const channels = [
      mkChannel(2, ["math"]),
      mkChannel(3, ["math", "gone"]),
      mkChannel(4, null),
      mkChannel(5, ["math"]),
      new Channel({
        id: 1,
        code: "__default_channel__",
        sellerId: 1,
        seller: new Seller({
          id: 1,
          name: "Default Seller",
          customFields: { categoryCodes: ["math"] },
        }),
      }),
    ];
    const math = new SellerCategory({
      id: 1,
      code: "math",
      name: "Math",
      facetIds: ["11"],
      collectionIds: [],
      isActive: true,
    });
    const connection = {
      getRepository: (_c: any, entity: any) =>
        entity === SellerCategory
          ? { find: vi.fn(async () => [math]) }
          : { find: vi.fn(async () => channels) },
    } as any;
    const facetService = {
      assignFacetsToChannel: vi.fn(async (_c: any, { channelId }: any) => {
        if (channelId === 5) throw new Error("boom");
      }),
    } as any;
    const service = new SellerCategoryService(
      connection,
      resolveSellerMarketplaceOptions(),
      facetService,
      { assignCollectionsToChannel: vi.fn() } as any,
    );

    const result = await service.reconcileAllSellerChannels({} as any);

    expect(result).toEqual({ scanned: 4, synced: 2, failed: 1, skipped: 1 });
    expect(facetService.assignFacetsToChannel).toHaveBeenCalledWith(
      expect.anything(),
      {
        channelId: 2,
        facetIds: ["11"],
      },
    );
  });
});
