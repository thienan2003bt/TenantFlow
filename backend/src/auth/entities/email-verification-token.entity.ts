import { Column, Entity, ForeignKey, Index, PrimaryColumn } from "typeorm";
import { User } from "./user.entity.js";

@Entity("email_verification_token")
export class EmailVerificationToken {
  @PrimaryColumn({ type: "uuid", primaryKeyConstraintName: "pk_email_verification_tokens" })
  id!: string;

  @Index("idx_email_verification_tokens_user_id")
  @Column({ name: "user_id", type: "uuid" })
  @ForeignKey(() => User, "id", {
    name: "fk_email_verification_tokens_user_id",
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
}
