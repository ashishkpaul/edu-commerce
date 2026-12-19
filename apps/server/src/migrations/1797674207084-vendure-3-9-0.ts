import {MigrationInterface, QueryRunner} from "typeorm";

export class Vendure3901797674207084 implements MigrationInterface {

   public async up(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`DROP INDEX "public"."IDX_9950eae3180f39c71978748bd0"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_86bc376c56af8cefd41a847a95"`, undefined);
        await queryRunner.query(`ALTER TABLE "order_line_reference" ADD "pricedExactly" boolean`, undefined);
        await queryRunner.query(`ALTER TABLE "order_line_reference" ADD "price" integer`, undefined);
        await queryRunner.query(`ALTER TABLE "order_line_reference" ADD "priceWithTax" integer`, undefined);
        await queryRunner.query(`ALTER TABLE "order_line" ADD "quotedQuantity" integer`, undefined);
        await queryRunner.query(`ALTER TABLE "order_line" ADD "quotedLinePrice" integer`, undefined);
        await queryRunner.query(`ALTER TABLE "administrator" ADD "invitedAt" TIMESTAMP`, undefined);
        await queryRunner.query(`ALTER TABLE "administrator" ADD "invitedById" integer`, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_7d6859fe69a16df257c3600ec6" ON "job_record" ("queueName", "state", "createdAt") `, undefined);
        await queryRunner.query(`ALTER TABLE "administrator" ADD CONSTRAINT "FK_968247b90d294bc94b04b7f48cf" FOREIGN KEY ("invitedById") REFERENCES "administrator"("id") ON DELETE SET NULL ON UPDATE NO ACTION`, undefined);
   }

   public async down(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`ALTER TABLE "administrator" DROP CONSTRAINT "FK_968247b90d294bc94b04b7f48cf"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_7d6859fe69a16df257c3600ec6"`, undefined);
        await queryRunner.query(`ALTER TABLE "administrator" DROP COLUMN "invitedById"`, undefined);
        await queryRunner.query(`ALTER TABLE "administrator" DROP COLUMN "invitedAt"`, undefined);
        await queryRunner.query(`ALTER TABLE "order_line" DROP COLUMN "quotedLinePrice"`, undefined);
        await queryRunner.query(`ALTER TABLE "order_line" DROP COLUMN "quotedQuantity"`, undefined);
        await queryRunner.query(`ALTER TABLE "order_line_reference" DROP COLUMN "priceWithTax"`, undefined);
        await queryRunner.query(`ALTER TABLE "order_line_reference" DROP COLUMN "price"`, undefined);
        await queryRunner.query(`ALTER TABLE "order_line_reference" DROP COLUMN "pricedExactly"`, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_86bc376c56af8cefd41a847a95" ON "job_record" ("createdAt") `, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_9950eae3180f39c71978748bd0" ON "stock_level" ("productVariantId") `, undefined);
   }

}
