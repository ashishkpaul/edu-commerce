import {MigrationInterface, QueryRunner} from "typeorm";

export class SellerCategoryAndPickupProfile1797094987559 implements MigrationInterface {

   public async up(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`CREATE TABLE "seller_category" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "code" character varying(64) NOT NULL, "name" character varying(160) NOT NULL, "description" text, "facetIds" text, "collectionIds" text, "allowedClassifications" text, "isActive" boolean NOT NULL DEFAULT true, "sortOrder" integer NOT NULL DEFAULT '0', "id" SERIAL NOT NULL, CONSTRAINT "PK_02843d0302eb33078e892218d9d" PRIMARY KEY ("id"))`, undefined);
        await queryRunner.query(`CREATE UNIQUE INDEX "UQ_seller_category_code" ON "seller_category" ("code") `, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_seller_category_active" ON "seller_category" ("isActive") `, undefined);
        await queryRunner.query(`CREATE TABLE "seller_pickup_profile" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "sellerId" integer NOT NULL, "channelId" integer NOT NULL, "stockLocationId" integer NOT NULL, "contactName" character varying(120) NOT NULL, "contactPhone" character varying(20) NOT NULL, "addressLine1" character varying(200) NOT NULL, "addressLine2" character varying(200), "landmark" character varying(200), "city" character varying(100) NOT NULL, "district" character varying(100) NOT NULL, "stateCode" character varying(3) NOT NULL, "postalCode" character varying(6) NOT NULL, "latitude" double precision, "longitude" double precision, "coordinateSource" character varying(16), "coordinateAccuracyM" double precision, "coordinatesCapturedAt" TIMESTAMP, "id" SERIAL NOT NULL, CONSTRAINT "PK_1dee4037f4e6e60193f2c5f2783" PRIMARY KEY ("id"))`, undefined);
        await queryRunner.query(`CREATE UNIQUE INDEX "UQ_seller_pickup_profile_seller" ON "seller_pickup_profile" ("sellerId") `, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_seller_pickup_profile_channel" ON "seller_pickup_profile" ("channelId") `, undefined);
        await queryRunner.query(`CREATE UNIQUE INDEX "UQ_seller_pickup_profile_stock_location" ON "seller_pickup_profile" ("stockLocationId") `, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_seller_pickup_profile_postal_code" ON "seller_pickup_profile" ("postalCode") `, undefined);
        await queryRunner.query(`ALTER TABLE "seller" ADD "customFieldsShipfrompostalcode" character varying(255)`, undefined);
        await queryRunner.query(`ALTER TABLE "seller" ADD "customFieldsShippingconfiguredat" TIMESTAMP(6)`, undefined);
        await queryRunner.query(`ALTER TABLE "seller" ADD "customFieldsCategorycodes" text`, undefined);
        await queryRunner.query(`ALTER TABLE "seller_application" ADD "categoryCodes" text`, undefined);
   }

   public async down(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`ALTER TABLE "seller_application" DROP COLUMN "categoryCodes"`, undefined);
        await queryRunner.query(`ALTER TABLE "seller" DROP COLUMN "customFieldsCategorycodes"`, undefined);
        await queryRunner.query(`ALTER TABLE "seller" DROP COLUMN "customFieldsShippingconfiguredat"`, undefined);
        await queryRunner.query(`ALTER TABLE "seller" DROP COLUMN "customFieldsShipfrompostalcode"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_seller_pickup_profile_postal_code"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."UQ_seller_pickup_profile_stock_location"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_seller_pickup_profile_channel"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."UQ_seller_pickup_profile_seller"`, undefined);
        await queryRunner.query(`DROP TABLE "seller_pickup_profile"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_seller_category_active"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."UQ_seller_category_code"`, undefined);
        await queryRunner.query(`DROP TABLE "seller_category"`, undefined);
   }

}
