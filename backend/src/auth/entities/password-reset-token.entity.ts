import { Check, Column, Entity, ForeignKey, Index, PrimaryColumn, Unique } from "typeorm";
import { User } from "./user.entity.js";

@Entity("password_reset_token")
@Unique("uq_password_reset_tokens_digest", ["tokenDigest"])
@Index("idx_password_reset_tokens_user_created", ["userId", "createdAt"])
@Check("ck_password_reset_tokens_digest", "token_digest ~ '^[0-9a-f]{64}$'")
@Check("ck_password_reset_tokens_expiry", "created_at < expires_at")
@Check(
  "ck_password_reset_tokens_consumption",
  "consumed_at IS NULL OR (created_at <= consumed_at AND consumed_at < expires_at)",
)
@Check(
  "ck_password_reset_tokens_invalidation",
  "invalidated_at IS NULL OR (created_at <= invalidated_at AND consumed_at IS NULL)",
)
@Check(
  "ck_password_reset_tokens_finite",
  "isfinite(created_at) AND isfinite(expires_at) AND (consumed_at IS NULL OR isfinite(consumed_at)) AND (invalidated_at IS NULL OR isfinite(invalidated_at))",
)
export class PasswordResetToken {
  @PrimaryColumn({ type: "uuid", primaryKeyConstraintName: "pk_password_reset_token" })
  id!: string;

  @Column({ name: "user_id", type: "uuid" })
  @ForeignKey(() => User, "id", {
    name: "fk_password_reset_tokens_user_id",
    onDelete: "RESTRICT",
    onUpdate: "RESTRICT",
  })
  userId!: string;

  @Column({ name: "email_canonical", type: "varchar", length: 254, collation: "C" })
  emailCanonical!: string;

  @Column({ name: "token_digest", type: "varchar", length: 64, select: false })
  tokenDigest!: string;

  @Column({ name: "created_at", type: "timestamptz", precision: 3, default: () => "CURRENT_TIMESTAMP(3)" })
  createdAt!: Date;

  @Column({ name: "expires_at", type: "timestamptz", precision: 3 })
  expiresAt!: Date;

  @Column({ name: "consumed_at", type: "timestamptz", precision: 3, nullable: true })
  consumedAt!: Date | null;

  @Column({ name: "invalidated_at", type: "timestamptz", precision: 3, nullable: true })
  invalidatedAt!: Date | null;
}
