import {MigrationInterface, QueryRunner} from "typeorm";

export class MixedFulfillmentV21795158414822 implements MigrationInterface {

   public async up(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`ALTER TABLE "fulfillment" DROP COLUMN "customFieldsMeetingurl"`, undefined);
        await queryRunner.query(`ALTER TABLE "fulfillment" DROP COLUMN "customFieldsCourseaccessurl"`, undefined);
        await queryRunner.query(`ALTER TABLE "fulfillment" ADD "customFieldsMeetingurls" text`, undefined);
        await queryRunner.query(`ALTER TABLE "fulfillment" ADD "customFieldsCourseaccessurls" text`, undefined);
   }

   public async down(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`ALTER TABLE "fulfillment" DROP COLUMN "customFieldsCourseaccessurls"`, undefined);
        await queryRunner.query(`ALTER TABLE "fulfillment" DROP COLUMN "customFieldsMeetingurls"`, undefined);
        await queryRunner.query(`ALTER TABLE "fulfillment" ADD "customFieldsCourseaccessurl" character varying(255)`, undefined);
        await queryRunner.query(`ALTER TABLE "fulfillment" ADD "customFieldsMeetingurl" character varying(255)`, undefined);
   }

}
