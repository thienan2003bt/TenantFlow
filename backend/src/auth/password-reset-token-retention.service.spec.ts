import type { EntityManager } from "typeorm";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { PasswordResetTokenRetentionService } from "./password-reset-token-retention.service.js";

const now: Date = new Date("2026-12-06T12:00:00.123Z");
const cutoff: Date = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

describe("Password reset retention orchestration (persistence doubled)", () => {
  const service: PasswordResetTokenRetentionService = new PasswordResetTokenRetentionService();
  let manager: EntityManager;
  let clock: ReturnType<typeof vi.fn>;
  let select: Record<string, ReturnType<typeof vi.fn>>;
  let remove: Record<string, ReturnType<typeof vi.fn>>;
  let getMany: Mock<() => Promise<{ id: string }[]>>;
  let execute: Mock<() => Promise<{ affected?: number | null }>>;
  let deleteBuilder: ReturnType<typeof vi.fn>;
  let nestedTransaction: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    clock = vi.fn().mockResolvedValue([{ now }]);
    getMany = vi.fn<() => Promise<{ id: string }[]>>().mockResolvedValue([]);
    execute = vi.fn<() => Promise<{ affected?: number | null }>>().mockResolvedValue({ affected: 0 });
    select = { getMany };
    for (const method of [
      "select",
      "where",
      "andWhere",
      "orWhere",
      "orderBy",
      "addOrderBy",
      "limit",
      "take",
      "setLock",
      "setOnLocked",
    ]) {
      select[method] = vi.fn().mockReturnValue(select);
    }
    remove = { execute };
    for (const method of ["delete", "from", "where", "andWhere", "whereInIds"]) {
      remove[method] = vi.fn().mockReturnValue(remove);
    }
    deleteBuilder = vi.fn().mockReturnValue(remove);
    nestedTransaction = vi.fn().mockRejectedValue(new Error("The caller already owns the transaction."));
    manager = {
      query: clock,
      getRepository: vi.fn().mockReturnValue({ createQueryBuilder: vi.fn().mockReturnValue(select) }),
      createQueryBuilder: deleteBuilder,
      transaction: nestedTransaction,
    } as unknown as EntityManager;
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("returns zero without issuing DELETE when no candidates qualify", async () => {
    await expect(service.cleanup(manager)).resolves.toBe(0);
    expect(deleteBuilder).not.toHaveBeenCalled();
    expect(nestedTransaction).not.toHaveBeenCalled();
  });

  it.each([1, 0, null, undefined])(
    "reports actual affected rows rather than the two selected IDs (%s)",
    async (affected) => {
      getMany.mockResolvedValue([{ id: "candidate-a" }, { id: "candidate-b" }]);
      execute.mockResolvedValue({ affected });
      await expect(service.cleanup(manager)).resolves.toBe(affected ?? 0);
      expect(nestedTransaction).not.toHaveBeenCalled();
    },
  );

  it("propagates database-clock failure without selecting or deleting", async () => {
    const failure: Error = new Error("synthetic clock failure");
    clock.mockRejectedValue(failure);
    await expect(service.cleanup(manager)).rejects.toBe(failure);
    expect(getMany).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });

  it("propagates candidate selection failure without deleting", async () => {
    const failure: Error = new Error("synthetic selection failure");
    getMany.mockRejectedValue(failure);
    await expect(service.cleanup(manager)).rejects.toBe(failure);
    expect(execute).not.toHaveBeenCalled();
  });

  it("propagates deletion failure so the caller can roll back", async () => {
    const failure: Error = new Error("synthetic deletion failure");
    getMany.mockResolvedValue([{ id: "candidate-a" }]);
    execute.mockRejectedValue(failure);
    await expect(service.cleanup(manager)).rejects.toBe(failure);
  });

  it("uses one PostgreSQL time sample for both predicates even if the application clock is far ahead", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2040-01-01T00:00:00Z"));
    getMany.mockResolvedValue([{ id: "candidate-a" }]);
    execute.mockResolvedValue({ affected: 1 });
    await expect(service.cleanup(manager)).resolves.toBe(1);
    expect(clock).toHaveBeenCalledTimes(1);
    expect(select.where).toHaveBeenCalledWith(expect.any(String), { cutoff });
    expect(remove.andWhere).toHaveBeenCalledWith(expect.any(String), { cutoff });
    expect(nestedTransaction).not.toHaveBeenCalled();
  });
});
