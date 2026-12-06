import { MigrationInterface, QueryRunner } from 'typeorm';

export class SellerApplicationHardening1796500000000 implements MigrationInterface {
    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(
            `ALTER TABLE "seller_application" ALTER COLUMN "passwordHash" DROP NOT NULL`,
        );
        await queryRunner.query(
            `ALTER TABLE "seller_application" ADD "publicTokenHash" character varying(128)`,
        );
        await queryRunner.query(
            `CREATE UNIQUE INDEX "IDX_seller_application_public_token_hash" ON "seller_application" ("publicTokenHash")`,
        );
        await queryRunner.query(
            `CREATE UNIQUE INDEX "UQ_seller_application_active_email" ON "seller_application" ("email") WHERE "status" IN ('PENDING_OTP', 'EMAIL_VERIFIED', 'PROVISIONING', 'PROVISIONED')`,
        );
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(
            `DROP INDEX "public"."UQ_seller_application_active_email"`,
        );
        await queryRunner.query(
            `DROP INDEX "public"."IDX_seller_application_public_token_hash"`,
        );
        await queryRunner.query(
            `ALTER TABLE "seller_application" DROP COLUMN "publicTokenHash"`,
        );
        await queryRunner.query(
            `ALTER TABLE "seller_application" ALTER COLUMN "passwordHash" SET NOT NULL`,
        );
    }
}
