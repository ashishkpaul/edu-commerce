import {MigrationInterface, QueryRunner} from "typeorm";

export class MixedFulfillment1795157679965 implements MigrationInterface {

   public async up(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`ALTER TABLE "fulfillment" ADD "customFieldsMeetingurl" character varying(255)`, undefined);
        await queryRunner.query(`ALTER TABLE "fulfillment" ADD "customFieldsCourseaccessurl" character varying(255)`, undefined);
        await queryRunner.query(`ALTER TABLE "shipping_method" ADD "customFieldsServicefulfillmentonly" boolean DEFAULT false`, undefined);
        await queryRunner.query(`ALTER TABLE "product_variant" ADD "customFieldsFulfillmenttype" character varying(255) DEFAULT 'physical'`, undefined);
   }

   public async down(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`ALTER TABLE "product_variant" DROP COLUMN "customFieldsFulfillmenttype"`, undefined);
        await queryRunner.query(`ALTER TABLE "shipping_method" DROP COLUMN "customFieldsServicefulfillmentonly"`, undefined);
        await queryRunner.query(`ALTER TABLE "fulfillment" DROP COLUMN "customFieldsCourseaccessurl"`, undefined);
        await queryRunner.query(`ALTER TABLE "fulfillment" DROP COLUMN "customFieldsMeetingurl"`, undefined);
   }

}
