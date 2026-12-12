async function main() {
  if (process.argv.length !== 2) {
    console.error("Usage: node scripts/cleanup-password-reset-tokens.mjs");
    process.exitCode = 1;
    return;
  }

  const { default: dataSource } = await import("../dist/database/data-source.js");
  const { PasswordResetTokenRetentionService } = await import("../dist/auth/password-reset-token-retention.service.js");

  let deletedCount;

  try {
    await dataSource.initialize();

    const service = new PasswordResetTokenRetentionService();

    deletedCount = await dataSource.transaction("READ COMMITTED", (manager) => service.cleanup(manager));
  } finally {
    if (dataSource.isInitialized) {
      await dataSource.destroy();
    }
  }

  console.log(`Deleted ${deletedCount} password reset token(s) beyond the seven-day retention period.`);
}

await main().catch(() => {
  console.error("Password reset token cleanup command failed. Check the database configuration and availability.");
  process.exitCode = 1;
});
