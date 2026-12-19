import {MigrationInterface, QueryRunner} from "typeorm";

export class BbbWebhookInbox1797654221094 implements MigrationInterface {

   public async up(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`CREATE TABLE "bbb_webhook_inbox" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "bbbMeetingId" character varying(100) NOT NULL, "status" character varying(20) NOT NULL DEFAULT 'RECEIVED', "attempts" integer NOT NULL DEFAULT '0', "processedAt" TIMESTAMP, "lastError" character varying(500), "id" SERIAL NOT NULL, CONSTRAINT "PK_0e1c414c68fc95f881a525fa59d" PRIMARY KEY ("id"))`, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_bbb_webhook_inbox_status" ON "bbb_webhook_inbox" ("status", "createdAt") `, undefined);
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_bbb_webhook_inbox_meeting" ON "bbb_webhook_inbox" ("bbbMeetingId") `, undefined);
   }

   public async down(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`DROP INDEX "public"."IDX_bbb_webhook_inbox_meeting"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_bbb_webhook_inbox_status"`, undefined);
        await queryRunner.query(`DROP TABLE "bbb_webhook_inbox"`, undefined);
   }

}
