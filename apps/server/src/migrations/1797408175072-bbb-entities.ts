import {MigrationInterface, QueryRunner} from "typeorm";

export class BbbEntities1797408175072 implements MigrationInterface {

   public async up(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`CREATE TABLE "bbb_server" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "name" character varying(100) NOT NULL, "apiUrl" character varying(500) NOT NULL, "secretEncrypted" text NOT NULL, "checksumAlgorithm" character varying(10) NOT NULL DEFAULT 'sha256', "enabled" boolean NOT NULL DEFAULT true, "id" SERIAL NOT NULL, CONSTRAINT "PK_e9efa7a5ab16f440529f42c4c0e" PRIMARY KEY ("id"))`, undefined);
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_bbb_server_name" ON "bbb_server" ("name") `, undefined);
        await queryRunner.query(`CREATE TABLE "bbb_meeting" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "bbbMeetingId" character varying(100) NOT NULL, "internalMeetingId" character varying(100), "state" character varying(20) NOT NULL DEFAULT 'PENDING', "version" integer NOT NULL DEFAULT '1', "scheduledEndAt" TIMESTAMP, "startedAt" TIMESTAMP, "endedAt" TIMESTAMP, "attemptCount" integer NOT NULL DEFAULT '0', "lastError" character varying(500), "id" SERIAL NOT NULL, "roomId" integer NOT NULL, "channelId" integer NOT NULL, "serverId" integer, CONSTRAINT "PK_33f2c503196edee1b2e5899083f" PRIMARY KEY ("id"))`, undefined);
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_bbb_meeting_one_open_per_room" ON "bbb_meeting" ("roomId") WHERE "state" IN ('PENDING', 'PROVISIONING', 'ACTIVE')`, undefined);
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_bbb_meeting_bbb_id" ON "bbb_meeting" ("bbbMeetingId") `, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_bbb_meeting_channel" ON "bbb_meeting" ("channelId") `, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_bbb_meeting_room" ON "bbb_meeting" ("roomId") `, undefined);
        await queryRunner.query(`CREATE TABLE "bbb_room" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "kind" character varying(20) NOT NULL DEFAULT 'FREE', "name" character varying(100) NOT NULL, "roomUid" character varying(100) NOT NULL, "state" character varying(20) NOT NULL DEFAULT 'IDLE', "version" integer NOT NULL DEFAULT '1', "lastError" character varying(500), "failureCount" integer NOT NULL DEFAULT '0', "id" SERIAL NOT NULL, "channelId" integer NOT NULL, CONSTRAINT "PK_a4a10e2e7560038a1470bfef788" PRIMARY KEY ("id"))`, undefined);
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_bbb_room_one_free_per_channel" ON "bbb_room" ("channelId") WHERE "kind" = 'FREE'`, undefined);
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_bbb_room_uid" ON "bbb_room" ("roomUid") `, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_bbb_room_channel" ON "bbb_room" ("channelId") `, undefined);
   }

   public async down(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`DROP INDEX "public"."IDX_bbb_room_channel"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_bbb_room_uid"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_bbb_room_one_free_per_channel"`, undefined);
        await queryRunner.query(`DROP TABLE "bbb_room"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_bbb_meeting_room"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_bbb_meeting_channel"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_bbb_meeting_bbb_id"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_bbb_meeting_one_open_per_room"`, undefined);
        await queryRunner.query(`DROP TABLE "bbb_meeting"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_bbb_server_name"`, undefined);
        await queryRunner.query(`DROP TABLE "bbb_server"`, undefined);
   }

}
