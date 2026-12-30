import {MigrationInterface, QueryRunner} from "typeorm";

export class DispatchStatus1798589191214 implements MigrationInterface {

   public async up(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`ALTER TABLE "fulfillment" ADD "customFieldsDispatchstatus" character varying(255)`, undefined);
   }

   public async down(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`ALTER TABLE "fulfillment" DROP COLUMN "customFieldsDispatchstatus"`, undefined);
   }

}
