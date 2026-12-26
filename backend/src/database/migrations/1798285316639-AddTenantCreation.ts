import type { MigrationInterface, QueryRunner } from "typeorm";

export class AddTenantCreation1798285316639 implements MigrationInterface {
  name: string = "AddTenantCreation1798285316639";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "tenants" ("id" uuid NOT NULL, "name" character varying(100) NOT NULL, "owner_user_id" uuid NOT NULL, "status" character varying(16) NOT NULL DEFAULT 'active', "created_at" TIMESTAMP(3) WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP(3), "updated_at" TIMESTAMP(3) WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP(3), "deleted_at" TIMESTAMP(3) WITH TIME ZONE, CONSTRAINT "ck_tenants_deleted_at" CHECK (deleted_at IS NULL OR (isfinite(deleted_at) AND deleted_at >= created_at)), CONSTRAINT "ck_tenants_timestamps" CHECK (isfinite(created_at) AND isfinite(updated_at) AND created_at <= updated_at), CONSTRAINT "ck_tenants_status" CHECK (status IN ('active', 'archived')), CONSTRAINT "ck_tenants_name" CHECK (char_length(name) BETWEEN 1 AND 100), CONSTRAINT "pk_tenants" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(`CREATE TABLE "tenant_memberships" ("id" uuid NOT NULL, "tenant_id" uuid NOT NULL, "user_id" uuid NOT NULL, "status" character varying(16) NOT NULL DEFAULT 'active', "created_at" TIMESTAMP(3) WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP(3), "updated_at" TIMESTAMP(3) WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP(3), "joined_at" TIMESTAMP(3) WITH TIME ZONE NOT NULL, "removed_at" TIMESTAMP(3) WITH TIME ZONE, CONSTRAINT "uq_tenant_memberships_tenant_user" UNIQUE ("tenant_id", "user_id"), CONSTRAINT "ck_tenant_memberships_removed_at" CHECK (removed_at IS NULL OR (
    isfinite(removed_at)
    AND joined_at <= removed_at
    AND removed_at <= updated_at
  )), CONSTRAINT "ck_tenant_memberships_timestamps" CHECK (isfinite(created_at)
    AND isfinite(updated_at)
    AND isfinite(joined_at)
    AND created_at <= joined_at
    AND joined_at <= updated_at), CONSTRAINT "ck_tenant_memberships_removal_state" CHECK ((status = 'removed') = (removed_at IS NOT NULL)), CONSTRAINT "ck_tenant_memberships_status" CHECK (status IN ('active', 'removed')), CONSTRAINT "pk_tenant_memberships" PRIMARY KEY ("id"))`);
    await queryRunner.query(
      `CREATE INDEX "idx_tenant_memberships_user_tenant" ON "tenant_memberships"  ("user_id", "tenant_id") `,
    );
    await queryRunner.query(
      `ALTER TABLE "tenants" ADD CONSTRAINT "fk_tenants_owner_user_id" FOREIGN KEY ("owner_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT`,
    );
    await queryRunner.query(
      `ALTER TABLE "tenant_memberships" ADD CONSTRAINT "fk_tenant_memberships_tenant_id" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT`,
    );
    await queryRunner.query(
      `ALTER TABLE "tenant_memberships" ADD CONSTRAINT "fk_tenant_memberships_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "tenant_memberships" DROP CONSTRAINT "fk_tenant_memberships_user_id"`);
    await queryRunner.query(`ALTER TABLE "tenant_memberships" DROP CONSTRAINT "fk_tenant_memberships_tenant_id"`);
    await queryRunner.query(`ALTER TABLE "tenants" DROP CONSTRAINT "fk_tenants_owner_user_id"`);
    await queryRunner.query(`DROP INDEX "public"."idx_tenant_memberships_user_tenant"`);
    await queryRunner.query(`DROP TABLE "tenant_memberships"`);
    await queryRunner.query(`DROP TABLE "tenants"`);
  }
}
