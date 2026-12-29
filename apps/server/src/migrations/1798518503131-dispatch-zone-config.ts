import {MigrationInterface, QueryRunner} from "typeorm";

export class DispatchZoneConfig1798518503131 implements MigrationInterface {

   public async up(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`CREATE TABLE "dispatch_zone_config" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "channelId" integer NOT NULL, "zoneCode" character varying(64) NOT NULL, "provider" character varying(64) NOT NULL DEFAULT 'local-hub', "enabled" boolean NOT NULL DEFAULT false, "pincodeAllowlist" character varying(6) array NOT NULL DEFAULT '{}', "maxDistanceKm" integer NOT NULL DEFAULT '7', "acceptanceWindowMinutes" integer NOT NULL DEFAULT '10', "maxDeliveryAttempts" integer NOT NULL DEFAULT '2', "maxPinAccuracyM" integer, "id" SERIAL NOT NULL, CONSTRAINT "PK_24d7b6901b27579eaa8c5fcce83" PRIMARY KEY ("id"))`, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_dispatch_zone_config_channel" ON "dispatch_zone_config" ("channelId") `, undefined);
        await queryRunner.query(`CREATE UNIQUE INDEX "UQ_dispatch_zone_config_channel_zone" ON "dispatch_zone_config" ("channelId", "zoneCode") `, undefined);
   }

   public async down(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`DROP INDEX "public"."UQ_dispatch_zone_config_channel_zone"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_dispatch_zone_config_channel"`, undefined);
        await queryRunner.query(`DROP TABLE "dispatch_zone_config"`, undefined);
   }

}
