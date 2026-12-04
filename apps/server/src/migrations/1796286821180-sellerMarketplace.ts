import {MigrationInterface, QueryRunner} from "typeorm";

export class SellerMarketplace1796286821180 implements MigrationInterface {

   public async up(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`ALTER TABLE "product_variant" DROP COLUMN "customFieldsIsdigitaldownload"`, undefined);
   }

   public async down(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`ALTER TABLE "product_variant" ADD "customFieldsIsdigitaldownload" boolean DEFAULT false`, undefined);
   }

}
