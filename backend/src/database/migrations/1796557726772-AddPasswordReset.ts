import { MigrationInterface, QueryRunner } from "typeorm";

export class AddPasswordReset1796557726772 implements MigrationInterface {
  name = "AddPasswordReset1796557726772";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "password_reset_token" ("id" uuid NOT NULL, "user_id" uuid NOT NULL, "email_canonical" character varying(254) COLLATE "C" NOT NULL, "token_digest" character varying(64) NOT NULL, "created_at" TIMESTAMP(3) WITH TIME ZONE NOT NULL DEFAULT ('now'::text)::timestamp(3) with time zone, "expires_at" TIMESTAMP(3) WITH TIME ZONE NOT NULL, "consumed_at" TIMESTAMP(3) WITH TIME ZONE, "invalidated_at" TIMESTAMP(3) WITH TIME ZONE, CONSTRAINT "pk_password_reset_token" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `ALTER TABLE "password_reset_token" ADD CONSTRAINT "fk_password_reset_tokens_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "password_reset_token" DROP CONSTRAINT "fk_password_reset_tokens_user_id"`);
    await queryRunner.query(`DROP TABLE "password_reset_token"`);
  }
}
