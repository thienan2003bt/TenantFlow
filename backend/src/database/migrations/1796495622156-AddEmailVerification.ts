import { MigrationInterface, QueryRunner } from "typeorm";

export class AddEmailVerification1796495622156 implements MigrationInterface {
  name = "AddEmailVerification1796495622156";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "email_verification_token" ("id" uuid NOT NULL, "user_id" uuid NOT NULL, "email_canonical" character varying(254) COLLATE "C" NOT NULL, "token_digest" character varying(64) NOT NULL, "created_at" TIMESTAMP(3) WITH TIME ZONE NOT NULL DEFAULT ('now'::text)::timestamp(3) with time zone, "expires_at" TIMESTAMP(3) WITH TIME ZONE NOT NULL, "consumed_at" TIMESTAMP(3) WITH TIME ZONE, CONSTRAINT "pk_email_verification_tokens" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "idx_email_verification_tokens_user_id" ON "email_verification_token"  ("user_id") `,
    );
    await queryRunner.query(
      `ALTER TABLE "email_verification_token" ADD CONSTRAINT "fk_email_verification_tokens_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "email_verification_token" DROP CONSTRAINT "fk_email_verification_tokens_user_id"`,
    );
    await queryRunner.query(`DROP INDEX "public"."idx_email_verification_tokens_user_id"`);
    await queryRunner.query(`DROP TABLE "email_verification_token"`);
  }
}
