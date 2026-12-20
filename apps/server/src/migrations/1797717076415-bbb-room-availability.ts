import {MigrationInterface, QueryRunner} from "typeorm";

export class BbbRoomAvailability1797717076415 implements MigrationInterface {

   public async up(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`ALTER TABLE "bbb_room" ADD "availableFrom" TIMESTAMP`, undefined);
        await queryRunner.query(`ALTER TABLE "bbb_room" ADD "availableUntil" TIMESTAMP`, undefined);
   }

   public async down(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`ALTER TABLE "bbb_room" DROP COLUMN "availableUntil"`, undefined);
        await queryRunner.query(`ALTER TABLE "bbb_room" DROP COLUMN "availableFrom"`, undefined);
   }

}
