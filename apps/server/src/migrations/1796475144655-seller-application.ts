import {MigrationInterface, QueryRunner} from "typeorm";

export class SellerApplication1796475144655 implements MigrationInterface {

   public async up(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`CREATE TABLE "seller_application" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "businessName" character varying(255) NOT NULL, "email" character varying(255) NOT NULL, "phone" character varying(32), "passwordHash" character varying(255) NOT NULL, "otpHash" character varying(128), "otpExpiresAt" TIMESTAMP, "otpAttempts" integer NOT NULL DEFAULT '0', "otpSentAt" TIMESTAMP, "status" character varying(32) NOT NULL DEFAULT 'PENDING_OTP', "provisionedChannelId" integer, "rejectionReason" character varying(255), "provisionedAt" TIMESTAMP, "rejectedAt" TIMESTAMP, "id" SERIAL NOT NULL, CONSTRAINT "PK_8d689b9539fa71271d9bf31881f" PRIMARY KEY ("id"))`, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_seller_application_email" ON "seller_application" ("email") `, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_seller_application_status" ON "seller_application" ("status") `, undefined);
   }

   public async down(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`DROP INDEX "public"."IDX_seller_application_status"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_seller_application_email"`, undefined);
        await queryRunner.query(`DROP TABLE "seller_application"`, undefined);
   }

}
