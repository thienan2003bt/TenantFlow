import { Inject, Injectable } from "@nestjs/common";
import { LocalVerificationMailerService } from "./local-verification-mailer.service.js";
import { InjectDataSource } from "@nestjs/typeorm";
import { DataSource, EntityManager, MoreThan } from "typeorm";
import { isPersistenceUnavailable } from "../database/is-persistence-unavailable.js";
import { PersistenceUnavailableError } from "../errors/persistence-unavailable.error.js";
import { User } from "./entities/user.entity.js";
import { UserStatus } from "@enums/user-status.enum.ts";
import { getDatabaseTimestamp } from "../database/database-time.js";
import { EmailVerificationToken } from "./entities/email-verification-token.entity.js";
import { randomBytes, randomUUID } from "node:crypto";
import { createSha256Digest } from "../utils/hash.utils.js";

interface VerificationDelivery {
  recipient: string;
  token: string;
  expiresAt: Date;
}

@Injectable()
export class EmailVerificationService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(LocalVerificationMailerService) private readonly mailer: LocalVerificationMailerService,
  ) {}

  /** Issues verification proof for an eligible account and delivers it after commit. */
  async request(userId: string): Promise<void> {
    let delivery: VerificationDelivery | null;

    try {
      delivery = await this.dataSource.transaction(
        "READ COMMITTED",
        async (manager: EntityManager): Promise<VerificationDelivery | null> => {
          const user: User | null = await manager.getRepository(User).findOne({
            where: { id: userId },
            lock: { mode: "pessimistic_write" },
          });
          if (
            user === null ||
            user.status !== UserStatus.PENDING_VERIFICATION ||
            user.emailVerifiedAt !== null ||
            user.deletedAt !== null
          ) {
            return null;
          }

          const now: Date = await getDatabaseTimestamp(manager);
          const hourAgo: Date = new Date(now.getTime() - 3_600_000);

          const recent: Pick<EmailVerificationToken, "createdAt">[] = await manager
            .getRepository(EmailVerificationToken)
            .find({
              select: { createdAt: true },
              where: { userId: user.id, createdAt: MoreThan(hourAgo) },
              order: { createdAt: "DESC" },
              take: 5,
            });

          const latest: Pick<EmailVerificationToken, "createdAt"> | undefined = recent[0];
          if (recent.length >= 5 || (latest !== undefined && now.getTime() - latest.createdAt.getTime() < 60_000)) {
            return null;
          }

          const token: string = randomBytes(32).toString("base64url");
          const expiresAt: Date = new Date(now.getTime() + 3_600_000);
          await manager.insert(EmailVerificationToken, {
            id: randomUUID(),
            userId: user.id,
            emailCanonical: user.emailCanonical,
            tokenDigest: createSha256Digest(token),
            createdAt: now,
            expiresAt,
            consumedAt: null,
          });

          return {
            recipient: user.email,
            token,
            expiresAt,
          };
        },
      );
    } catch (error: unknown) {
      if (isPersistenceUnavailable(error) === true) {
        throw new PersistenceUnavailableError(undefined, error);
      }
      throw error;
    }

    if (delivery !== null) {
      await this.mailer.send(delivery.recipient, delivery.token, delivery.expiresAt);
    }
  }
}
