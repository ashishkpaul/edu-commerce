import {MigrationInterface, QueryRunner} from "typeorm";

export class BbbFreeRoomAllowance1797480772105 implements MigrationInterface {

   public async up(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`CREATE TABLE "bbb_allowance_grant" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "dayKey" character varying(10) NOT NULL, "monthKey" character varying(7) NOT NULL, "reservedSeconds" integer NOT NULL, "id" SERIAL NOT NULL, "channelId" integer NOT NULL, "meetingId" integer NOT NULL, CONSTRAINT "PK_153c885589e186f7dd5e87b924f" PRIMARY KEY ("id"))`, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_bbb_allowance_grant_channel_month" ON "bbb_allowance_grant" ("channelId", "monthKey") `, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_bbb_allowance_grant_channel_day" ON "bbb_allowance_grant" ("channelId", "dayKey") `, undefined);
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_bbb_allowance_grant_meeting" ON "bbb_allowance_grant" ("meetingId") `, undefined);
        await queryRunner.query(`CREATE TABLE "bbb_usage_adjustment" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "dayKey" character varying(10) NOT NULL, "monthKey" character varying(7) NOT NULL, "deltaSeconds" integer NOT NULL, "reason" character varying(500) NOT NULL, "id" SERIAL NOT NULL, "channelId" integer NOT NULL, "meetingId" integer, "actorAdministratorId" integer, CONSTRAINT "PK_ca907700c1283b4deede633b9c1" PRIMARY KEY ("id"))`, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_bbb_usage_adjustment_channel_month" ON "bbb_usage_adjustment" ("channelId", "monthKey") `, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_bbb_usage_adjustment_channel_day" ON "bbb_usage_adjustment" ("channelId", "dayKey") `, undefined);
        await queryRunner.query(`CREATE TABLE "bbb_usage_ledger" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "kind" character varying(30) NOT NULL, "seconds" integer NOT NULL, "source" character varying(20) NOT NULL, "id" SERIAL NOT NULL, "meetingId" integer NOT NULL, "grantId" integer NOT NULL, "channelId" integer NOT NULL, CONSTRAINT "PK_e5ad686221af6583ea7f7b2dab9" PRIMARY KEY ("id"))`, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_bbb_usage_ledger_channel" ON "bbb_usage_ledger" ("channelId") `, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_bbb_usage_ledger_grant" ON "bbb_usage_ledger" ("grantId") `, undefined);
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_bbb_usage_ledger_unique" ON "bbb_usage_ledger" ("meetingId", "grantId", "kind") `, undefined);
   }

   public async down(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`DROP INDEX "public"."IDX_bbb_usage_ledger_unique"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_bbb_usage_ledger_grant"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_bbb_usage_ledger_channel"`, undefined);
        await queryRunner.query(`DROP TABLE "bbb_usage_ledger"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_bbb_usage_adjustment_channel_day"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_bbb_usage_adjustment_channel_month"`, undefined);
        await queryRunner.query(`DROP TABLE "bbb_usage_adjustment"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_bbb_allowance_grant_meeting"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_bbb_allowance_grant_channel_day"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_bbb_allowance_grant_channel_month"`, undefined);
        await queryRunner.query(`DROP TABLE "bbb_allowance_grant"`, undefined);
   }

}
