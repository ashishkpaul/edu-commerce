import {MigrationInterface, QueryRunner} from "typeorm";

export class DispatchRequestEnrolmentAudit1798664443648 implements MigrationInterface {

   public async up(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`CREATE TABLE "dispatch_seller_enrolment" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "optedInAt" TIMESTAMP, "approvedAt" TIMESTAMP, "suspendedAt" TIMESTAMP, "id" SERIAL NOT NULL, "channelId" integer NOT NULL, "optedInByUserId" integer, "approvedByUserId" integer, "suspendedByUserId" integer, CONSTRAINT "PK_09fd1a18b663b91f1020340a205" PRIMARY KEY ("id"))`, undefined);
        await queryRunner.query(`CREATE UNIQUE INDEX "UQ_dispatch_seller_enrolment_channel" ON "dispatch_seller_enrolment" ("channelId") `, undefined);
        await queryRunner.query(`CREATE TABLE "dispatch_audit_entry" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "subject" character varying(32) NOT NULL, "action" character varying(32) NOT NULL, "previousValue" character varying(64), "newValue" character varying(64), "reason" character varying(500), "id" SERIAL NOT NULL, "channelId" integer NOT NULL, "actorUserId" integer, CONSTRAINT "PK_9cc90739324f1aa8ca4bcb39a82" PRIMARY KEY ("id"))`, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_dispatch_audit_entry_channel" ON "dispatch_audit_entry" ("channelId") `, undefined);
        await queryRunner.query(`CREATE TABLE "dispatch_request" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "dispatchRequestId" character varying(64) NOT NULL, "attempt" integer NOT NULL DEFAULT '1', "provider" character varying(64) NOT NULL, "state" character varying(16) NOT NULL DEFAULT 'QUEUED', "sendAttempts" integer NOT NULL DEFAULT '0', "lockedUntil" TIMESTAMP, "providerReference" character varying(128), "lastErrorCode" character varying(64), "zoneCode" character varying(64) NOT NULL, "maxDistanceKm" integer NOT NULL, "distanceMetres" integer NOT NULL, "acceptanceWindowMinutes" integer NOT NULL, "maxDeliveryAttempts" integer NOT NULL, "pincodeAllowlist" character varying(6) array NOT NULL DEFAULT '{}', "id" SERIAL NOT NULL, "fulfillmentId" integer NOT NULL, "channelId" integer NOT NULL, "orderId" integer NOT NULL, CONSTRAINT "PK_29811f02d455b1286b2b78debfe" PRIMARY KEY ("id"))`, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_dispatch_request_channel" ON "dispatch_request" ("channelId") `, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_dispatch_request_state" ON "dispatch_request" ("state") `, undefined);
        await queryRunner.query(`CREATE UNIQUE INDEX "UQ_dispatch_request_fulfillment_attempt" ON "dispatch_request" ("fulfillmentId", "attempt") `, undefined);
        await queryRunner.query(`CREATE UNIQUE INDEX "UQ_dispatch_request_dispatch_request_id" ON "dispatch_request" ("dispatchRequestId") `, undefined);
   }

   public async down(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`DROP INDEX "public"."UQ_dispatch_request_dispatch_request_id"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."UQ_dispatch_request_fulfillment_attempt"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_dispatch_request_state"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_dispatch_request_channel"`, undefined);
        await queryRunner.query(`DROP TABLE "dispatch_request"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_dispatch_audit_entry_channel"`, undefined);
        await queryRunner.query(`DROP TABLE "dispatch_audit_entry"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."UQ_dispatch_seller_enrolment_channel"`, undefined);
        await queryRunner.query(`DROP TABLE "dispatch_seller_enrolment"`, undefined);
   }

}
