import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

/** Seeds known local-only actors and pagination data on the freshly migrated owned database. */
export async function seedBrowserFixtures(dataSource, backend, runId) {
  const { PasswordService } = await import(pathToFileURL(resolve(backend, "dist/auth/password/password.service.js")));
  // Intentionally public synthetic credentials, valid only on this disposable run.
  const password = "Browser-Acceptance-7391!Cedar";
  const passwordHash = await new PasswordService().hash(password);
  const actors = {};
  const tenants = {};
  await dataSource.transaction(async (manager) => {
    const [{ now }] = await manager.query("SELECT date_trunc('milliseconds', clock_timestamp()) AS now");
    for (const name of ["flow", "owner", "outsider", "pending", "authLoss", "uncertain", "paged"]) {
      const id = randomUUID();
      const email = `${name.toLowerCase()}.${runId.slice(0, 8)}@browser.example.test`;
      actors[name] = { id, email };
      await manager.query(
        "INSERT INTO users (id,email,email_canonical,status,email_verified_at,created_at,updated_at) VALUES ($1,$2,$2,$3,$4,$5,$5)",
        [id, email, name === "pending" ? "pending_verification" : "active", name === "pending" ? null : now, now],
      );
      await manager.query("INSERT INTO password_credentials (user_id,password_hash,created_at) VALUES ($1,$2,$3)", [
        id,
        passwordHash,
        now,
      ]);
    }
    async function tenant(owner, name, id = randomUUID()) {
      await manager.query("INSERT INTO tenants (id,name,owner_user_id,created_at,updated_at) VALUES ($1,$2,$3,$4,$4)", [
        id,
        name,
        actors[owner].id,
        now,
      ]);
      await manager.query(
        "INSERT INTO tenant_memberships (id,tenant_id,user_id,created_at,updated_at,joined_at) VALUES ($1,$2,$3,$4,$4,$4)",
        [randomUUID(), id, actors[owner].id, now],
      );
      return { id, name };
    }
    tenants.owner = await tenant("owner", "Private A workspace");
    tenants.authLoss = await tenant("authLoss", "Session-bound workspace");
    tenants.paged = [];
    for (let index = 1; index <= 23; index++) {
      tenants.paged.push(
        await tenant(
          "paged",
          index === 23 ? "<script>plain text</script>" : `Workspace ${index}`,
          `50000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
        ),
      );
    }
  });
  return { runId, password, actors, tenants };
}
