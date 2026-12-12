import type { MigrationInterface, QueryRunner } from "typeorm";

export class AddPasswordResetConstraints21796558239904 implements MigrationInterface {
  name: string = "AddPasswordResetConstraints21796558239904";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "password_reset_token" RENAME CONSTRAINT "UQ_4e0f19ff58f3a627bce69deec05" TO "uq_password_reset_tokens_digest"',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "password_reset_token" RENAME CONSTRAINT "uq_password_reset_tokens_digest" TO "UQ_4e0f19ff58f3a627bce69deec05"',
    );
  }
}
