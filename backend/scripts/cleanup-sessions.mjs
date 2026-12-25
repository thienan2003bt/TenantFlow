async function main() {
  const { default: dataSource } = await import("../dist/database/data-source.js");
  const { SessionService } = await import("../dist/auth/session.service.js");

  try {
    await dataSource.initialize();

    const sessions = new SessionService();
    const deleted = await dataSource.transaction((manager) => sessions.cleanup(manager));

    console.log(`Deleted ${deleted} session(s) beyond the seven-day retention period.`);
  } finally {
    if (dataSource.isInitialized) {
      await dataSource.destroy();
    }
  }
}

await main().catch(() => {
  console.error("Session cleanup command failed. Check the database configuration and availability.");
  process.exitCode = 1;
});
