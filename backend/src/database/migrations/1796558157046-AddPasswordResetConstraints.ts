import type { MigrationInterface, QueryRunner } from "typeorm";

export class AddPasswordResetConstraints1796558157046 implements MigrationInterface {
  name: string = "AddPasswordResetConstraints1796558157046";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "password_reset_token" ADD CONSTRAINT "UQ_4e0f19ff58f3a627bce69deec05" UNIQUE ("token_digest")`,
    );
    await queryRunner.query(
      `CREATE INDEX "idx_password_reset_tokens_user_created" ON "password_reset_token"  ("user_id", "created_at") `,
    );
    await queryRunner.query(
      `ALTER TABLE "password_reset_token" ADD CONSTRAINT "ck_password_reset_tokens_finite" CHECK (isfinite(created_at) AND isfinite(expires_at) AND (consumed_at IS NULL OR isfinite(consumed_at)) AND (invalidated_at IS NULL OR isfinite(invalidated_at)))`,
    );
    await queryRunner.query(
      `ALTER TABLE "password_reset_token" ADD CONSTRAINT "ck_password_reset_tokens_invalidation" CHECK (invalidated_at IS NULL OR (created_at <= invalidated_at AND consumed_at IS NULL))`,
    );
    await queryRunner.query(
      `ALTER TABLE "password_reset_token" ADD CONSTRAINT "ck_password_reset_tokens_consumption" CHECK (consumed_at IS NULL OR (created_at <= consumed_at AND consumed_at < expires_at))`,
    );
    await queryRunner.query(
      `ALTER TABLE "password_reset_token" ADD CONSTRAINT "ck_password_reset_tokens_expiry" CHECK (created_at < expires_at)`,
    );
    await queryRunner.query(
      `ALTER TABLE "password_reset_token" ADD CONSTRAINT "ck_password_reset_tokens_digest" CHECK (token_digest ~ '^[0-9a-f]{64}$')`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "password_reset_token" DROP CONSTRAINT "ck_password_reset_tokens_digest"`);
    await queryRunner.query(`ALTER TABLE "password_reset_token" DROP CONSTRAINT "ck_password_reset_tokens_expiry"`);
    await queryRunner.query(
      `ALTER TABLE "password_reset_token" DROP CONSTRAINT "ck_password_reset_tokens_consumption"`,
    );
    await queryRunner.query(
      `ALTER TABLE "password_reset_token" DROP CONSTRAINT "ck_password_reset_tokens_invalidation"`,
    );
    await queryRunner.query(`ALTER TABLE "password_reset_token" DROP CONSTRAINT "ck_password_reset_tokens_finite"`);
    await queryRunner.query(`DROP INDEX "public"."idx_password_reset_tokens_user_created"`);
    await queryRunner.query(`ALTER TABLE "password_reset_token" DROP CONSTRAINT "UQ_4e0f19ff58f3a627bce69deec05"`);
  }
}
