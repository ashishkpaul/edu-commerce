import {MigrationInterface, QueryRunner} from "typeorm";

export class ReviewAttendanceEvidence1797389936999 implements MigrationInterface {

   public async up(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`CREATE TABLE "review_attendance_evidence" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "attendanceId" character varying(100) NOT NULL, "sessionRef" character varying(100) NOT NULL, "attendedSeconds" integer NOT NULL, "occurredAt" TIMESTAMP NOT NULL, "id" SERIAL NOT NULL, "customerId" integer NOT NULL, "orderLineId" integer NOT NULL, "productId" integer NOT NULL, "channelId" integer NOT NULL, CONSTRAINT "PK_2275bde8d3385dc0dd093604af6" PRIMARY KEY ("id"))`, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_review_attendance_evidence_customer" ON "review_attendance_evidence" ("customerId") `, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_review_attendance_evidence_line" ON "review_attendance_evidence" ("orderLineId") `, undefined);
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_review_attendance_evidence_attendance" ON "review_attendance_evidence" ("attendanceId") `, undefined);
   }

   public async down(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`DROP INDEX "public"."IDX_review_attendance_evidence_attendance"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_review_attendance_evidence_line"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_review_attendance_evidence_customer"`, undefined);
        await queryRunner.query(`DROP TABLE "review_attendance_evidence"`, undefined);
   }

}
