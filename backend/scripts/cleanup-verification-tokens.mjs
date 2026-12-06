async function main() {
  if (process.argv.length !== 2) {
    console.error("Usage: node scripts/cleanup-verification-tokens.mjs");
    process.exitCode = 1;
    return;
  }

  const { default: dataSource } = await import(
    "../dist/database/data-source.js"
  );
  const { EmailVerificationTokenRetentionService } = await import(
    "../dist/auth/email-verification-token-retention.service.js"
  );

  let deletedCount;

  try {
    await dataSource.initialize();

    const service = new EmailVerificationTokenRetentionService();

    deletedCount = await dataSource.transaction((manager) =>
      service.cleanup(manager),
    );
  } finally {
    if (dataSource.isInitialized) {
      await dataSource.destroy();
    }
  }

  console.log(
    `Deleted ${deletedCount} verification token(s) beyond the seven-day retention period.`,
  );
}

await main().catch(() => {
  console.error(
    "Verification token cleanup command failed. Check the database configuration and availability.",
  );
  process.exitCode = 1;
});