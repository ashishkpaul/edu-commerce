import {MigrationInterface, QueryRunner} from "typeorm";

export class MixedFulfillmentIsDigital1795174974867 implements MigrationInterface {

   public async up(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`ALTER TABLE "product_variant" ADD "customFieldsIsdigital" boolean DEFAULT false`, undefined);
   }

   public async down(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`ALTER TABLE "product_variant" DROP COLUMN "customFieldsIsdigital"`, undefined);
   }

}
