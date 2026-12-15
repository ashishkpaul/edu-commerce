import {MigrationInterface, QueryRunner} from "typeorm";

export class BuyerEngagementReviews1797263952877 implements MigrationInterface {

   public async up(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`CREATE TABLE "product_review" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "evidenceKind" character varying(40) NOT NULL, "rating" integer NOT NULL, "title" character varying(255), "body" text, "authorDisplayName" character varying(100) NOT NULL, "state" character varying(16) NOT NULL DEFAULT 'PENDING', "platformDecisionLocked" boolean NOT NULL DEFAULT false, "moderatedAt" TIMESTAMP, "replyBody" text, "repliedAt" TIMESTAMP, "id" SERIAL NOT NULL, "channelId" integer NOT NULL, "productId" integer NOT NULL, "customerId" integer, "orderLineId" integer, "serviceEnquiryId" integer, "repliedByAdministratorId" integer, CONSTRAINT "PK_6c00bd3bbee662e1f7a97dbce9a" PRIMARY KEY ("id"))`, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_product_review_customer" ON "product_review" ("customerId") `, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_product_review_channel_state" ON "product_review" ("channelId", "state", "createdAt") `, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_product_review_product_state" ON "product_review" ("productId", "state", "createdAt") `, undefined);
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_product_review_service_enquiry" ON "product_review" ("serviceEnquiryId") `, undefined);
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_product_review_order_line" ON "product_review" ("orderLineId") `, undefined);
        await queryRunner.query(`CREATE TABLE "product_review_audit" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "action" character varying(16) NOT NULL, "actorType" character varying(16) NOT NULL, "fromState" character varying(16), "toState" character varying(16), "note" text, "id" SERIAL NOT NULL, "reviewId" integer NOT NULL, "channelId" integer NOT NULL, "actorId" integer, CONSTRAINT "PK_1afc9b634b6419761ee5d2d6cf7" PRIMARY KEY ("id"))`, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_product_review_audit_review" ON "product_review_audit" ("reviewId", "createdAt") `, undefined);
        await queryRunner.query(`CREATE TABLE "product_review_report" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "reason" character varying(24) NOT NULL, "resolvedAt" TIMESTAMP, "id" SERIAL NOT NULL, "reviewId" integer NOT NULL, "reporterCustomerId" integer NOT NULL, CONSTRAINT "PK_63430235a5500380a0af75262a7" PRIMARY KEY ("id"))`, undefined);
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_product_review_report_unique" ON "product_review_report" ("reviewId", "reporterCustomerId") `, undefined);
        await queryRunner.query(`CREATE TABLE "product_review_channels_channel" ("productReviewId" integer NOT NULL, "channelId" integer NOT NULL, CONSTRAINT "PK_51967ecef2ea2023aca155a0fe5" PRIMARY KEY ("productReviewId", "channelId"))`, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_a45e8e994441d0dd092c0397ec" ON "product_review_channels_channel" ("productReviewId") `, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_4bbb0b9750bf5fea5ead93dd2b" ON "product_review_channels_channel" ("channelId") `, undefined);
        await queryRunner.query(`ALTER TABLE "product_review" ADD CONSTRAINT "FK_06e7335708b5e7870f1eaa608d2" FOREIGN KEY ("productId") REFERENCES "product"("id") ON DELETE CASCADE ON UPDATE NO ACTION`, undefined);
        await queryRunner.query(`ALTER TABLE "product_review" ADD CONSTRAINT "FK_73994c5bf5e1fa155b6f5237ea2" FOREIGN KEY ("customerId") REFERENCES "customer"("id") ON DELETE SET NULL ON UPDATE NO ACTION`, undefined);
        await queryRunner.query(`ALTER TABLE "product_review" ADD CONSTRAINT "FK_348bf3e1f6a8655b8e16cbfc85d" FOREIGN KEY ("orderLineId") REFERENCES "order_line"("id") ON DELETE CASCADE ON UPDATE NO ACTION`, undefined);
        await queryRunner.query(`ALTER TABLE "product_review_report" ADD CONSTRAINT "FK_dad2229fe3fe0e50ca8ab10731a" FOREIGN KEY ("reviewId") REFERENCES "product_review"("id") ON DELETE CASCADE ON UPDATE NO ACTION`, undefined);
        await queryRunner.query(`ALTER TABLE "product_review_report" ADD CONSTRAINT "FK_48fad9b1fce4c41efbbd6fe40c9" FOREIGN KEY ("reporterCustomerId") REFERENCES "customer"("id") ON DELETE CASCADE ON UPDATE NO ACTION`, undefined);
        await queryRunner.query(`ALTER TABLE "product_review_channels_channel" ADD CONSTRAINT "FK_a45e8e994441d0dd092c0397ecb" FOREIGN KEY ("productReviewId") REFERENCES "product_review"("id") ON DELETE CASCADE ON UPDATE CASCADE`, undefined);
        await queryRunner.query(`ALTER TABLE "product_review_channels_channel" ADD CONSTRAINT "FK_4bbb0b9750bf5fea5ead93dd2be" FOREIGN KEY ("channelId") REFERENCES "channel"("id") ON DELETE CASCADE ON UPDATE CASCADE`, undefined);
   }

   public async down(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`ALTER TABLE "product_review_channels_channel" DROP CONSTRAINT "FK_4bbb0b9750bf5fea5ead93dd2be"`, undefined);
        await queryRunner.query(`ALTER TABLE "product_review_channels_channel" DROP CONSTRAINT "FK_a45e8e994441d0dd092c0397ecb"`, undefined);
        await queryRunner.query(`ALTER TABLE "product_review_report" DROP CONSTRAINT "FK_48fad9b1fce4c41efbbd6fe40c9"`, undefined);
        await queryRunner.query(`ALTER TABLE "product_review_report" DROP CONSTRAINT "FK_dad2229fe3fe0e50ca8ab10731a"`, undefined);
        await queryRunner.query(`ALTER TABLE "product_review" DROP CONSTRAINT "FK_348bf3e1f6a8655b8e16cbfc85d"`, undefined);
        await queryRunner.query(`ALTER TABLE "product_review" DROP CONSTRAINT "FK_73994c5bf5e1fa155b6f5237ea2"`, undefined);
        await queryRunner.query(`ALTER TABLE "product_review" DROP CONSTRAINT "FK_06e7335708b5e7870f1eaa608d2"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_4bbb0b9750bf5fea5ead93dd2b"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_a45e8e994441d0dd092c0397ec"`, undefined);
        await queryRunner.query(`DROP TABLE "product_review_channels_channel"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_product_review_report_unique"`, undefined);
        await queryRunner.query(`DROP TABLE "product_review_report"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_product_review_audit_review"`, undefined);
        await queryRunner.query(`DROP TABLE "product_review_audit"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_product_review_order_line"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_product_review_service_enquiry"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_product_review_product_state"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_product_review_channel_state"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_product_review_customer"`, undefined);
        await queryRunner.query(`DROP TABLE "product_review"`, undefined);
   }

}
