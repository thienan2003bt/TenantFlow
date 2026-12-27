export interface BrowserRuntime {
  runId: string;
  database: { container: string; port: number; password: string };
}

export const frontendOrigin: string = "http://localhost:3000";
export const apiOrigin: string = "http://localhost:14400";
export const runtime: BrowserRuntime | null = JSON.parse(process.env.TENANTFLOW_BROWSER_FIXTURES ?? "null");
if (
  process.env.TENANTFLOW_BROWSER_DISCOVERY !== "1" &&
  (runtime === null || runtime.runId !== process.env.TENANTFLOW_BROWSER_RUN || runtime.database === undefined)
) {
  throw new Error("Missing owned browser fixture; use npm run test:browser.");
}
