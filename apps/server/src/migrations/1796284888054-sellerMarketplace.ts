import {MigrationInterface, QueryRunner} from "typeorm";

export class SellerMarketplace1796284888054 implements MigrationInterface {

   public async up(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`ALTER TABLE "product_variant" DROP COLUMN "customFieldsServiceclassification"`, undefined);
        await queryRunner.query(`ALTER TABLE "product_variant" DROP COLUMN "customFieldsDeliverymode"`, undefined);
   }

   public async down(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`ALTER TABLE "product_variant" ADD "customFieldsDeliverymode" character varying(255) DEFAULT 'LIVE_SESSION'`, undefined);
        await queryRunner.query(`ALTER TABLE "product_variant" ADD "customFieldsServiceclassification" character varying(255) DEFAULT 'PREPAID_SERVICE'`, undefined);
   }

}
