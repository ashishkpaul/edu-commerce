import {MigrationInterface, QueryRunner} from "typeorm";

export class BbbRoomInvite1797584826092 implements MigrationInterface {

   public async up(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`CREATE TABLE "bbb_room_invite" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "tokenHash" character varying(64) NOT NULL, "expiresAt" TIMESTAMP NOT NULL, "revokedAt" TIMESTAMP, "useCount" integer NOT NULL DEFAULT '0', "maxUses" integer NOT NULL DEFAULT '3', "id" SERIAL NOT NULL, "roomId" integer NOT NULL, "channelId" integer NOT NULL, "createdByUserId" integer, CONSTRAINT "PK_41c5f55771bf677e9f8d59a5b2c" PRIMARY KEY ("id"))`, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_bbb_room_invite_room" ON "bbb_room_invite" ("roomId") `, undefined);
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_bbb_room_invite_token" ON "bbb_room_invite" ("tokenHash") `, undefined);
   }

   public async down(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`DROP INDEX "public"."IDX_bbb_room_invite_token"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_bbb_room_invite_room"`, undefined);
        await queryRunner.query(`DROP TABLE "bbb_room_invite"`, undefined);
   }

}
