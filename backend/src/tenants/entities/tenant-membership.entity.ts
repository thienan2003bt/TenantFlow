import { Check, Column, Entity, ForeignKey, Index, PrimaryColumn, Unique } from "typeorm";
import { User } from "../../auth/entities/user.entity.js";
import { Tenant } from "./tenant.entity.js";

export type TenantMembershipStatus = "active" | "removed";

@Entity("tenant_memberships")
@Unique("uq_tenant_memberships_tenant_user", ["tenantId", "userId"])
@Index("idx_tenant_memberships_user_tenant", ["userId", "tenantId"])
@Check("ck_tenant_memberships_status", "status IN ('active', 'removed')")
@Check("ck_tenant_memberships_removal_state", "(status = 'removed') = (removed_at IS NOT NULL)")
@Check(
  "ck_tenant_memberships_timestamps",
  `isfinite(created_at)
    AND isfinite(updated_at)
    AND isfinite(joined_at)
    AND created_at <= joined_at
    AND joined_at <= updated_at`,
)
@Check(
  "ck_tenant_memberships_removed_at",
  `removed_at IS NULL OR (
    isfinite(removed_at)
    AND joined_at <= removed_at
    AND removed_at <= updated_at
  )`,
)
export class TenantMembership {
  @PrimaryColumn({
    type: "uuid",
    primaryKeyConstraintName: "pk_tenant_memberships",
  })
  id: string;

  @Column({ name: "tenant_id", type: "uuid" })
  @ForeignKey(() => Tenant, "id", {
    name: "fk_tenant_memberships_tenant_id",
    onDelete: "RESTRICT",
    onUpdate: "RESTRICT",
  })
  tenantId: string;

  @Column({ name: "user_id", type: "uuid" })
  @ForeignKey(() => User, "id", {
    name: "fk_tenant_memberships_user_id",
    onDelete: "RESTRICT",
    onUpdate: "RESTRICT",
  })
  userId: string;

  @Column({ type: "varchar", length: 16, default: "active" })
  status: TenantMembershipStatus;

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

  @Column({ name: "joined_at", type: "timestamptz", precision: 3 })
  joinedAt: Date;

  @Column({
    name: "removed_at",
    type: "timestamptz",
    precision: 3,
    nullable: true,
  })
  removedAt: Date | null;
}
