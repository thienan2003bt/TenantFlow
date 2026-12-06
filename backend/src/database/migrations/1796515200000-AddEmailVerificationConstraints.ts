import type { MigrationInterface, QueryRunner } from "typeorm";

export class AddEmailVerificationConstraints1796515200000 implements MigrationInterface {
  name: string = "AddEmailVerificationConstraints1796515200000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "email_verification_token"
      ADD CONSTRAINT "uq_email_verification_tokens_digest" UNIQUE ("token_digest"),
      ADD CONSTRAINT "ck_email_verification_tokens_digest" CHECK (token_digest ~ '^[0-9a-f]{64}$'),
      ADD CONSTRAINT "ck_email_verification_tokens_expiry" CHECK (created_at < expires_at),
      ADD CONSTRAINT "ck_email_verification_tokens_consumption"
        CHECK (consumed_at IS NULL OR (created_at <= consumed_at AND consumed_at < expires_at)),
      ADD CONSTRAINT "ck_email_verification_tokens_finite"
        CHECK (isfinite(created_at) AND isfinite(expires_at) AND (consumed_at IS NULL OR isfinite(consumed_at)))`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "email_verification_token"
      DROP CONSTRAINT "ck_email_verification_tokens_finite",
      DROP CONSTRAINT "ck_email_verification_tokens_consumption",
      DROP CONSTRAINT "ck_email_verification_tokens_expiry",
      DROP CONSTRAINT "ck_email_verification_tokens_digest",
      DROP CONSTRAINT "uq_email_verification_tokens_digest"`);
  }
}
