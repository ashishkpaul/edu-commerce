import {MigrationInterface, QueryRunner} from "typeorm";

export class SellerMarketplace1796274334716 implements MigrationInterface {

   public async up(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`CREATE TABLE "service_enquiry" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "code" character varying(64) NOT NULL, "sellerId" integer NOT NULL, "channelId" integer NOT NULL, "productId" integer NOT NULL, "productVariantId" integer, "buyerCustomerId" integer, "buyerName" character varying(160) NOT NULL, "buyerEmail" character varying(255) NOT NULL, "buyerPhone" character varying(48), "message" text NOT NULL, "pricingDisplayModeSnapshot" character varying(32) NOT NULL DEFAULT 'ON_REQUEST', "indicativePriceSnapshot" character varying(120), "status" character varying(48) NOT NULL DEFAULT 'NEW', "acknowledgedAt" TIMESTAMP, "contactedAt" TIMESTAMP, "convertedAt" TIMESTAMP, "closedAt" TIMESTAMP, "notificationSentAt" TIMESTAMP, "completionReportedAt" TIMESTAMP, "completionReportedByAdministratorId" integer, "completionSummary" text, "buyerConfirmationTokenHash" character varying(128), "buyerConfirmationExpiresAt" TIMESTAMP, "buyerConfirmedAt" TIMESTAMP, "buyerDisputedAt" TIMESTAMP, "disputeCategory" character varying(64), "disputeReason" text, "disputeResolvedAt" TIMESTAMP, "disputeResolvedByAdministratorId" integer, "disputeResolutionNotes" text, "reviewEligibilityCreatedAt" TIMESTAMP, "id" SERIAL NOT NULL, CONSTRAINT "PK_265acae9662efa83892e18acc5b" PRIMARY KEY ("id"))`, undefined);
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_service_enquiry_code" ON "service_enquiry" ("code") `, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_service_enquiry_channel" ON "service_enquiry" ("channelId") `, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_service_enquiry_confirmation_token_hash" ON "service_enquiry" ("buyerConfirmationTokenHash") `, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_service_enquiry_buyer_customer" ON "service_enquiry" ("buyerCustomerId") `, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_service_enquiry_channel_status" ON "service_enquiry" ("channelId", "status") `, undefined);
        await queryRunner.query(`CREATE TABLE "service_enquiry_audit" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "enquiryId" integer NOT NULL, "channelId" integer NOT NULL, "actorType" character varying(32) NOT NULL, "actorId" integer, "previousStatus" character varying(48), "newStatus" character varying(48) NOT NULL, "note" text, "metadata" text, "id" SERIAL NOT NULL, CONSTRAINT "PK_bc71adbf24d464e6115c200a462" PRIMARY KEY ("id"))`, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_service_enquiry_audit_channel" ON "service_enquiry_audit" ("channelId") `, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_service_enquiry_audit_enquiry" ON "service_enquiry_audit" ("enquiryId", "createdAt") `, undefined);
        await queryRunner.query(`CREATE TABLE "seller_lifecycle_audit" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "sellerId" integer NOT NULL, "channelId" integer, "actorAdministratorId" integer, "actorType" character varying(32) NOT NULL, "previousStatus" character varying(64), "newStatus" character varying(64) NOT NULL, "reason" text, "metadata" text, "id" SERIAL NOT NULL, CONSTRAINT "PK_f76d4b4729ff22ddc15e7cab369" PRIMARY KEY ("id"))`, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_seller_lifecycle_audit_channel" ON "seller_lifecycle_audit" ("channelId") `, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_seller_lifecycle_audit_seller" ON "seller_lifecycle_audit" ("sellerId", "createdAt") `, undefined);
        await queryRunner.query(`CREATE TABLE "seller_verification_token" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "sellerId" integer NOT NULL, "purpose" character varying(48) NOT NULL, "targetIdentifier" character varying(255) NOT NULL, "tokenHash" character varying(128) NOT NULL, "expiresAt" TIMESTAMP NOT NULL, "consumedAt" TIMESTAMP, "attemptCount" integer NOT NULL DEFAULT '0', "maxAttempts" integer NOT NULL DEFAULT '5', "lastAttemptAt" TIMESTAMP, "id" SERIAL NOT NULL, CONSTRAINT "PK_d5095135afe3ae507162279ac4e" PRIMARY KEY ("id"))`, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_seller_verification_token_seller" ON "seller_verification_token" ("sellerId") `, undefined);
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_seller_verification_token_hash" ON "seller_verification_token" ("tokenHash") `, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_seller_verification_token_seller_purpose" ON "seller_verification_token" ("sellerId", "purpose") `, undefined);
        await queryRunner.query(`CREATE TABLE "service_enquiry_channels_channel" ("serviceEnquiryId" integer NOT NULL, "channelId" integer NOT NULL, CONSTRAINT "PK_e95cc547d7984095b58d098feac" PRIMARY KEY ("serviceEnquiryId", "channelId"))`, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_fcaa826d904051e597c33ea06a" ON "service_enquiry_channels_channel" ("serviceEnquiryId") `, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_4856b4f378d518ad3046326532" ON "service_enquiry_channels_channel" ("channelId") `, undefined);
        await queryRunner.query(`ALTER TABLE "product" ADD "customFieldsServiceclassification" character varying(255) DEFAULT 'PREPAID_SERVICE'`, undefined);
        await queryRunner.query(`ALTER TABLE "product" ADD "customFieldsDeliverymode" character varying(255) DEFAULT 'LIVE_SESSION'`, undefined);
        await queryRunner.query(`ALTER TABLE "product" ADD "customFieldsPricingdisplaymode" character varying(255) DEFAULT 'FIXED'`, undefined);
        await queryRunner.query(`ALTER TABLE "product" ADD "customFieldsIndicativepricetext" character varying(255)`, undefined);
        await queryRunner.query(`ALTER TABLE "product" ADD "customFieldsPostpaidnotice" text DEFAULT 'Payment is agreed and settled directly between buyer and seller outside Saa9vi. Saa9vi does not collect or verify external postpaid payments.'`, undefined);
        await queryRunner.query(`ALTER TABLE "product" ADD "customFieldsOwnerchannelid" integer`, undefined);
        await queryRunner.query(`ALTER TABLE "fulfillment" ADD "customFieldsDigitaldeliveryreferences" text`, undefined);
        await queryRunner.query(`ALTER TABLE "product_variant" ADD "customFieldsIsdigitaldownload" boolean DEFAULT false`, undefined);
        await queryRunner.query(`ALTER TABLE "product_variant" ADD "customFieldsDigitalassetreference" character varying(255)`, undefined);
        await queryRunner.query(`ALTER TABLE "seller" ADD "customFieldsStatus" character varying(255) DEFAULT 'PENDING_CONTACT_VERIFICATION'`, undefined);
        await queryRunner.query(`ALTER TABLE "seller" ADD "customFieldsContactemail" character varying(255)`, undefined);
        await queryRunner.query(`ALTER TABLE "seller" ADD "customFieldsContactphone" character varying(255)`, undefined);
        await queryRunner.query(`ALTER TABLE "seller" ADD "customFieldsEmailverified" boolean DEFAULT false`, undefined);
        await queryRunner.query(`ALTER TABLE "seller" ADD "customFieldsPhoneverified" boolean DEFAULT false`, undefined);
        await queryRunner.query(`ALTER TABLE "seller" ADD "customFieldsTestintegrationverified" boolean DEFAULT false`, undefined);
        await queryRunner.query(`ALTER TABLE "seller" ADD "customFieldsLivecredentialsconfigured" boolean DEFAULT false`, undefined);
        await queryRunner.query(`ALTER TABLE "seller" ADD "customFieldsLivepaymentsenabled" boolean DEFAULT false`, undefined);
        await queryRunner.query(`ALTER TABLE "seller" ADD "customFieldsPrimarychannelid" integer`, undefined);
        await queryRunner.query(`ALTER TABLE "seller" ADD "customFieldsApprovedat" TIMESTAMP(6)`, undefined);
        await queryRunner.query(`ALTER TABLE "seller" ADD "customFieldsStatusreason" text`, undefined);
        await queryRunner.query(`ALTER TABLE "seller" ADD "customFieldsPublicheadline" character varying(255)`, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_708a639346bfb636c7cfc332d8" ON "product" ("customFieldsServiceclassification") `, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_ef560c02695cffb9012b6a8a93" ON "seller" ("customFieldsStatus") `, undefined);
        await queryRunner.query(`ALTER TABLE "service_enquiry_channels_channel" ADD CONSTRAINT "FK_fcaa826d904051e597c33ea06ab" FOREIGN KEY ("serviceEnquiryId") REFERENCES "service_enquiry"("id") ON DELETE CASCADE ON UPDATE CASCADE`, undefined);
        await queryRunner.query(`ALTER TABLE "service_enquiry_channels_channel" ADD CONSTRAINT "FK_4856b4f378d518ad30463265324" FOREIGN KEY ("channelId") REFERENCES "channel"("id") ON DELETE CASCADE ON UPDATE CASCADE`, undefined);
   }

   public async down(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`ALTER TABLE "service_enquiry_channels_channel" DROP CONSTRAINT "FK_4856b4f378d518ad30463265324"`, undefined);
        await queryRunner.query(`ALTER TABLE "service_enquiry_channels_channel" DROP CONSTRAINT "FK_fcaa826d904051e597c33ea06ab"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_ef560c02695cffb9012b6a8a93"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_708a639346bfb636c7cfc332d8"`, undefined);
        await queryRunner.query(`ALTER TABLE "seller" DROP COLUMN "customFieldsPublicheadline"`, undefined);
        await queryRunner.query(`ALTER TABLE "seller" DROP COLUMN "customFieldsStatusreason"`, undefined);
        await queryRunner.query(`ALTER TABLE "seller" DROP COLUMN "customFieldsApprovedat"`, undefined);
        await queryRunner.query(`ALTER TABLE "seller" DROP COLUMN "customFieldsPrimarychannelid"`, undefined);
        await queryRunner.query(`ALTER TABLE "seller" DROP COLUMN "customFieldsLivepaymentsenabled"`, undefined);
        await queryRunner.query(`ALTER TABLE "seller" DROP COLUMN "customFieldsLivecredentialsconfigured"`, undefined);
        await queryRunner.query(`ALTER TABLE "seller" DROP COLUMN "customFieldsTestintegrationverified"`, undefined);
        await queryRunner.query(`ALTER TABLE "seller" DROP COLUMN "customFieldsPhoneverified"`, undefined);
        await queryRunner.query(`ALTER TABLE "seller" DROP COLUMN "customFieldsEmailverified"`, undefined);
        await queryRunner.query(`ALTER TABLE "seller" DROP COLUMN "customFieldsContactphone"`, undefined);
        await queryRunner.query(`ALTER TABLE "seller" DROP COLUMN "customFieldsContactemail"`, undefined);
        await queryRunner.query(`ALTER TABLE "seller" DROP COLUMN "customFieldsStatus"`, undefined);
        await queryRunner.query(`ALTER TABLE "product_variant" DROP COLUMN "customFieldsDigitalassetreference"`, undefined);
        await queryRunner.query(`ALTER TABLE "product_variant" DROP COLUMN "customFieldsIsdigitaldownload"`, undefined);
        await queryRunner.query(`ALTER TABLE "fulfillment" DROP COLUMN "customFieldsDigitaldeliveryreferences"`, undefined);
        await queryRunner.query(`ALTER TABLE "product" DROP COLUMN "customFieldsOwnerchannelid"`, undefined);
        await queryRunner.query(`ALTER TABLE "product" DROP COLUMN "customFieldsPostpaidnotice"`, undefined);
        await queryRunner.query(`ALTER TABLE "product" DROP COLUMN "customFieldsIndicativepricetext"`, undefined);
        await queryRunner.query(`ALTER TABLE "product" DROP COLUMN "customFieldsPricingdisplaymode"`, undefined);
        await queryRunner.query(`ALTER TABLE "product" DROP COLUMN "customFieldsDeliverymode"`, undefined);
        await queryRunner.query(`ALTER TABLE "product" DROP COLUMN "customFieldsServiceclassification"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_4856b4f378d518ad3046326532"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_fcaa826d904051e597c33ea06a"`, undefined);
        await queryRunner.query(`DROP TABLE "service_enquiry_channels_channel"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_seller_verification_token_seller_purpose"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_seller_verification_token_hash"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_seller_verification_token_seller"`, undefined);
        await queryRunner.query(`DROP TABLE "seller_verification_token"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_seller_lifecycle_audit_seller"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_seller_lifecycle_audit_channel"`, undefined);
        await queryRunner.query(`DROP TABLE "seller_lifecycle_audit"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_service_enquiry_audit_enquiry"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_service_enquiry_audit_channel"`, undefined);
        await queryRunner.query(`DROP TABLE "service_enquiry_audit"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_service_enquiry_channel_status"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_service_enquiry_buyer_customer"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_service_enquiry_confirmation_token_hash"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_service_enquiry_channel"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_service_enquiry_code"`, undefined);
        await queryRunner.query(`DROP TABLE "service_enquiry"`, undefined);
   }

}
