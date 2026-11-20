import {MigrationInterface, QueryRunner} from "typeorm";

export class MixedFulfillmentV31795158640306 implements MigrationInterface {

   public async up(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`ALTER TABLE "fulfillment" ADD "customFieldsDownloadurls" text`, undefined);
   }

   public async down(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`ALTER TABLE "fulfillment" DROP COLUMN "customFieldsDownloadurls"`, undefined);
   }

}
