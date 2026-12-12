import {MigrationInterface, QueryRunner} from "typeorm";

export class SellerMarketplace1797072744834 implements MigrationInterface {

   public async up(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`CREATE TABLE "seller_category" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "code" character varying(64) NOT NULL, "name" character varying(160) NOT NULL, "description" text, "facetIds" text, "collectionIds" text, "allowedClassifications" text, "isActive" boolean NOT NULL DEFAULT true, "sortOrder" integer NOT NULL DEFAULT '0', "id" SERIAL NOT NULL, CONSTRAINT "PK_02843d0302eb33078e892218d9d" PRIMARY KEY ("id"))`, undefined);
        await queryRunner.query(`CREATE UNIQUE INDEX "UQ_seller_category_code" ON "seller_category" ("code") `, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_seller_category_active" ON "seller_category" ("isActive") `, undefined);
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
        await queryRunner.query(`DROP INDEX "public"."IDX_seller_category_active"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."UQ_seller_category_code"`, undefined);
        await queryRunner.query(`DROP TABLE "seller_category"`, undefined);
   }

}
