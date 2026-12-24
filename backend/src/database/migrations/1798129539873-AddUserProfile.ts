import type { MigrationInterface, QueryRunner } from "typeorm";

export class AddUserProfile1798129539873 implements MigrationInterface {
  name: string = "AddUserProfile1798129539873";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TABLE "user_profiles" (
      "user_id" uuid NOT NULL,
      "first_name" varchar(100), "last_name" varchar(100), "bio" varchar(500),
      "revision" integer NOT NULL DEFAULT 1,
      "created_at" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
      "updated_at" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
      CONSTRAINT "pk_user_profiles" PRIMARY KEY ("user_id"),
      CONSTRAINT "fk_user_profiles_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
      CONSTRAINT "ck_user_profiles_first_name" CHECK (first_name IS NULL OR char_length(first_name) BETWEEN 1 AND 100),
      CONSTRAINT "ck_user_profiles_last_name" CHECK (last_name IS NULL OR char_length(last_name) BETWEEN 1 AND 100),
      CONSTRAINT "ck_user_profiles_bio" CHECK (bio IS NULL OR char_length(bio) BETWEEN 1 AND 500),
      CONSTRAINT "ck_user_profiles_revision" CHECK (revision >= 1),
      CONSTRAINT "ck_user_profiles_timestamps" CHECK (isfinite(created_at) AND isfinite(updated_at) AND created_at <= updated_at)
    )`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE "user_profiles"');
  }
}
