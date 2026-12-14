import {MigrationInterface, QueryRunner} from "typeorm";

export class BuyerEngagement1797217889967 implements MigrationInterface {

   public async up(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`CREATE TABLE "customer_favorite" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "id" SERIAL NOT NULL, "customerId" integer NOT NULL, "productId" integer NOT NULL, CONSTRAINT "PK_0dd110bf166ec809fa954de90ee" PRIMARY KEY ("id"))`, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_b8222a1a4d71013f353b5e23bd" ON "customer_favorite" ("productId") `, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_f8fcffe2327cb267216ba04d19" ON "customer_favorite" ("customerId", "createdAt") `, undefined);
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_3cf0b8c41a5740ce3f87e70adc" ON "customer_favorite" ("customerId", "productId") `, undefined);
        await queryRunner.query(`ALTER TABLE "customer_favorite" ADD CONSTRAINT "FK_5a0f2aa73b1f19bf554ee1b9917" FOREIGN KEY ("customerId") REFERENCES "customer"("id") ON DELETE CASCADE ON UPDATE NO ACTION`, undefined);
        await queryRunner.query(`ALTER TABLE "customer_favorite" ADD CONSTRAINT "FK_b8222a1a4d71013f353b5e23bd6" FOREIGN KEY ("productId") REFERENCES "product"("id") ON DELETE CASCADE ON UPDATE NO ACTION`, undefined);
   }

   public async down(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`ALTER TABLE "customer_favorite" DROP CONSTRAINT "FK_b8222a1a4d71013f353b5e23bd6"`, undefined);
        await queryRunner.query(`ALTER TABLE "customer_favorite" DROP CONSTRAINT "FK_5a0f2aa73b1f19bf554ee1b9917"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_3cf0b8c41a5740ce3f87e70adc"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_f8fcffe2327cb267216ba04d19"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_b8222a1a4d71013f353b5e23bd"`, undefined);
        await queryRunner.query(`DROP TABLE "customer_favorite"`, undefined);
   }

}
