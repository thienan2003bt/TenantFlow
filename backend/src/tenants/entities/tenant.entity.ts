import { Check, Column, Entity, ForeignKey, PrimaryColumn } from "typeorm";
import { User } from "../../auth/entities/user.entity.js";

export type TenantStatus = "active" | "archived";

@Entity("tenants")
@Check("ck_tenants_name", "char_length(name) BETWEEN 1 AND 100")
@Check("ck_tenants_status", "status IN ('active', 'archived')")
@Check("ck_tenants_timestamps", "isfinite(created_at) AND isfinite(updated_at) AND created_at <= updated_at")
@Check("ck_tenants_deleted_at", "deleted_at IS NULL OR (isfinite(deleted_at) AND deleted_at >= created_at)")
export class Tenant {
  @PrimaryColumn({ type: "uuid", primaryKeyConstraintName: "pk_tenants" })
  id: string;

  @Column({ type: "varchar", length: 100 })
  name: string;

  @Column({ name: "owner_user_id", type: "uuid" })
  @ForeignKey(() => User, "id", {
    name: "fk_tenants_owner_user_id",
    onDelete: "RESTRICT",
    onUpdate: "RESTRICT",
  })
  ownerUserId: string;

  @Column({ type: "varchar", length: 16, default: "active" })
  status: TenantStatus;

  @Column({
    name: "created_at",
    type: "timestamptz",
    precision: 3,
    default: () => "CURRENT_TIMESTAMP(3)",
  })
  createdAt: Date;

  @Column({
    name: "updated_at",
    type: "timestamptz",
    precision: 3,
    default: () => "CURRENT_TIMESTAMP(3)",
  })
  updatedAt: Date;

  @Column({
    name: "deleted_at",
    type: "timestamptz",
    precision: 3,
    nullable: true,
  })
  deletedAt: Date | null;
}
