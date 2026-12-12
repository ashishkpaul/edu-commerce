import {MigrationInterface, QueryRunner} from "typeorm";

/**
 * Catch-up migration: `seller_category`, `seller_pickup_profile`, and the columns that the entities and
 * custom fields gained after the initial schema snapshot (Seller `categoryCodes`, `shipFromPostalCode`,
 * `shippingConfiguredAt`; `seller_application.categoryCodes`).
 *
 * Written with IF [NOT] EXISTS so it is safe on environments where these objects were already created
 * out-of-band (for example a development database that was once synchronised).
 */

export class SellerCategoryAndPickupProfile1797074975728 implements MigrationInterface {

   public async up(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`CREATE TABLE IF NOT EXISTS "seller_category" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "code" character varying(64) NOT NULL, "name" character varying(160) NOT NULL, "description" text, "facetIds" text, "collectionIds" text, "allowedClassifications" text, "isActive" boolean NOT NULL DEFAULT true, "sortOrder" integer NOT NULL DEFAULT '0', "id" SERIAL NOT NULL, CONSTRAINT "PK_02843d0302eb33078e892218d9d" PRIMARY KEY ("id"))`, undefined);
        await queryRunner.query(`CREATE UNIQUE INDEX IF NOT EXISTS "UQ_seller_category_code" ON "seller_category" ("code") `, undefined);
        await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_seller_category_active" ON "seller_category" ("isActive") `, undefined);
        await queryRunner.query(`CREATE TABLE IF NOT EXISTS "seller_pickup_profile" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "sellerId" integer NOT NULL, "channelId" integer NOT NULL, "stockLocationId" integer NOT NULL, "contactName" character varying(120) NOT NULL, "contactPhone" character varying(20) NOT NULL, "addressLine1" character varying(200) NOT NULL, "addressLine2" character varying(200), "landmark" character varying(200), "city" character varying(100) NOT NULL, "district" character varying(100) NOT NULL, "stateCode" character varying(3) NOT NULL, "postalCode" character varying(6) NOT NULL, "latitude" double precision, "longitude" double precision, "coordinateSource" character varying(16), "coordinateAccuracyM" double precision, "coordinatesCapturedAt" TIMESTAMP, "id" SERIAL NOT NULL, CONSTRAINT "PK_1dee4037f4e6e60193f2c5f2783" PRIMARY KEY ("id"))`, undefined);
        await queryRunner.query(`CREATE UNIQUE INDEX IF NOT EXISTS "UQ_seller_pickup_profile_seller" ON "seller_pickup_profile" ("sellerId") `, undefined);
        await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_seller_pickup_profile_channel" ON "seller_pickup_profile" ("channelId") `, undefined);
        await queryRunner.query(`CREATE UNIQUE INDEX IF NOT EXISTS "UQ_seller_pickup_profile_stock_location" ON "seller_pickup_profile" ("stockLocationId") `, undefined);
        await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_seller_pickup_profile_postal_code" ON "seller_pickup_profile" ("postalCode") `, undefined);
        await queryRunner.query(`ALTER TABLE "seller" ADD IF NOT EXISTS "customFieldsShipfrompostalcode" character varying(255)`, undefined);
        await queryRunner.query(`ALTER TABLE "seller" ADD IF NOT EXISTS "customFieldsShippingconfiguredat" TIMESTAMP(6)`, undefined);
        await queryRunner.query(`ALTER TABLE "seller" ADD IF NOT EXISTS "customFieldsCategorycodes" text`, undefined);
        await queryRunner.query(`ALTER TABLE "seller_application" ADD IF NOT EXISTS "categoryCodes" text`, undefined);
   }

   public async down(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`ALTER TABLE "seller_application" DROP COLUMN IF EXISTS "categoryCodes"`, undefined);
        await queryRunner.query(`ALTER TABLE "seller" DROP COLUMN IF EXISTS "customFieldsCategorycodes"`, undefined);
        await queryRunner.query(`ALTER TABLE "seller" DROP COLUMN IF EXISTS "customFieldsShippingconfiguredat"`, undefined);
        await queryRunner.query(`ALTER TABLE "seller" DROP COLUMN IF EXISTS "customFieldsShipfrompostalcode"`, undefined);
        await queryRunner.query(`DROP INDEX IF EXISTS "public"."IDX_seller_pickup_profile_postal_code"`, undefined);
        await queryRunner.query(`DROP INDEX IF EXISTS "public"."UQ_seller_pickup_profile_stock_location"`, undefined);
        await queryRunner.query(`DROP INDEX IF EXISTS "public"."IDX_seller_pickup_profile_channel"`, undefined);
        await queryRunner.query(`DROP INDEX IF EXISTS "public"."UQ_seller_pickup_profile_seller"`, undefined);
        await queryRunner.query(`DROP TABLE IF EXISTS "seller_pickup_profile"`, undefined);
        await queryRunner.query(`DROP INDEX IF EXISTS "public"."IDX_seller_category_active"`, undefined);
        await queryRunner.query(`DROP INDEX IF EXISTS "public"."UQ_seller_category_code"`, undefined);
        await queryRunner.query(`DROP TABLE IF EXISTS "seller_category"`, undefined);
   }

}
