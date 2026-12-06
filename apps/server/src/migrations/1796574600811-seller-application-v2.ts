import {MigrationInterface, QueryRunner} from "typeorm";

export class SellerApplicationV21796574600811 implements MigrationInterface {

   public async up(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`ALTER TABLE "seller_application" ADD "publicTokenHash" character varying(128)`, undefined);
        await queryRunner.query(`ALTER TABLE "seller_application" ALTER COLUMN "passwordHash" DROP NOT NULL`, undefined);
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_seller_application_public_token_hash" ON "seller_application" ("publicTokenHash") `, undefined);
        await queryRunner.query(`CREATE UNIQUE INDEX "UQ_seller_application_active_email" ON "seller_application" ("email") WHERE "status" IN ('PENDING_OTP', 'EMAIL_VERIFIED', 'PROVISIONING', 'PROVISIONED')`, undefined);
   }

   public async down(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`DROP INDEX "public"."UQ_seller_application_active_email"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_seller_application_public_token_hash"`, undefined);
        await queryRunner.query(`ALTER TABLE "seller_application" ALTER COLUMN "passwordHash" SET NOT NULL`, undefined);
        await queryRunner.query(`ALTER TABLE "seller_application" DROP COLUMN "publicTokenHash"`, undefined);
   }

}
