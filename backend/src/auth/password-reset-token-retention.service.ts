import { Injectable } from "@nestjs/common";
import type { DeleteResult, EntityManager } from "typeorm";
import { getDatabaseTimestamp } from "../database/database-time.js";
import { PasswordResetToken } from "./entities/password-reset-token.entity.js";

const RETENTION_MS: number = 7 * 24 * 60 * 60 * 1000; // 7 days
const CLEANUP_BATCH_SIZE: number = 100;

@Injectable()
export class PasswordResetTokenRetentionService {
  /** Deletes one bounded batch of reset tokens beyond their retention period. */
  async cleanup(manager: EntityManager): Promise<number> {
    const now: Date = await getDatabaseTimestamp(manager);
    const cutoff: Date = new Date(now.getTime() - RETENTION_MS);

    const eligibilityQuery: string = `(expires_at <= :cutoff OR consumed_at <= :cutoff OR invalidated_at <= :cutoff)`;

    const candidates: PasswordResetToken[] = await manager
      .getRepository(PasswordResetToken)
      .createQueryBuilder("token")
      .select("token.id")
      .where(eligibilityQuery, { cutoff })
      .orderBy("token.id", "ASC")
      .limit(CLEANUP_BATCH_SIZE)
      .setLock("pessimistic_write")
      .setOnLocked("skip_locked")
      .getMany();
    if (candidates.length === 0) {
      return 0;
    }

    const ids: string[] = candidates.map((token: PasswordResetToken): string => token.id);
    const deleted: DeleteResult = await manager
      .createQueryBuilder()
      .delete()
      .from(PasswordResetToken)
      .whereInIds(ids)
      .andWhere(eligibilityQuery, { cutoff })
      .execute();
    return deleted.affected ?? 0;
  }
}
