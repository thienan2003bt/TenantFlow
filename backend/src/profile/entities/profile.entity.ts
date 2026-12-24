import { Check, Column, Entity, ForeignKey, PrimaryColumn } from "typeorm";
import { User } from "../../auth/entities/user.entity.js";

@Entity("user_profiles")
@Check("ck_user_profiles_first_name", "first_name IS NULL OR char_length(first_name) BETWEEN 1 AND 100")
@Check("ck_user_profiles_last_name", "last_name IS NULL OR char_length(last_name) BETWEEN 1 AND 100")
@Check("ck_user_profiles_bio", "bio IS NULL OR char_length(bio) BETWEEN 1 AND 500")
@Check("ck_user_profiles_revision", "revision >= 1")
@Check("ck_user_profiles_timestamps", "isfinite(created_at) AND isfinite(updated_at) AND created_at <= updated_at")
export class Profile {
  @PrimaryColumn({ name: "user_id", type: "uuid", primaryKeyConstraintName: "pk_user_profiles" })
  @ForeignKey(() => User, "id", { name: "fk_user_profiles_user_id", onDelete: "RESTRICT", onUpdate: "RESTRICT" })
  userId: string;

  @Column({ name: "first_name", type: "varchar", length: 100, nullable: true })
  firstName: string | null;

  @Column({ name: "last_name", type: "varchar", length: 100, nullable: true })
  lastName: string | null;

  @Column({ type: "varchar", length: 500, nullable: true })
  bio: string | null;

  @Column({ type: "integer", default: 1 })
  revision: number;

  @Column({ name: "created_at", type: "timestamptz", precision: 3, default: () => "CURRENT_TIMESTAMP(3)" })
  createdAt: Date;

  @Column({ name: "updated_at", type: "timestamptz", precision: 3, default: () => "CURRENT_TIMESTAMP(3)" })
  updatedAt: Date;
}
