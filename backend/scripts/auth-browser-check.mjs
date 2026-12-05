import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const assets = new Map([
  [
    "/",
    {
      type: "text/html; charset=utf-8",
      content: readFileSync(new URL("./auth-browser-check/index.html", import.meta.url)),
    },
  ],
  [
    "/styles.css",
    {
      type: "text/css; charset=utf-8",
      content: readFileSync(new URL("./auth-browser-check/styles.css", import.meta.url)),
    },
  ],
  [
    "/app.js",
    {
      type: "text/javascript; charset=utf-8",
      content: readFileSync(new URL("./auth-browser-check/app.js", import.meta.url)),
    },
  ],
]);

/** Creates the local acceptance page server using a fixed asset allowlist. */
export function createAuthBrowserCheckServer() {
  return createServer((request, response) => {
    response.setHeader("Cache-Control", "no-store");
    if (request.method !== "GET" && request.method !== "HEAD") {
      response.writeHead(405, { Allow: "GET, HEAD", "Content-Type": "text/plain; charset=utf-8" });
      response.end("Method not allowed.");
      return;
    }
    const path = (request.url ?? "/").split("?")[0];
    const asset = assets.get(path);
    if (asset === undefined) {
      response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      response.end("Not found.");
      return;
    }
    response.writeHead(200, { "Content-Type": asset.type });
    response.end(request.method === "HEAD" ? undefined : asset.content);
  });
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const server = createAuthBrowserCheckServer();
  server.on("error", (error) => {
    console.error(
      error.code === "EADDRINUSE"
        ? "Port 3000 is in use. Stop its server before starting this check page."
        : error.message,
    );
    process.exitCode = 1;
  });
  server.listen(3000, "127.0.0.1", () => {
    console.log("Open http://localhost:3000 in a normal browser tab. Stop this page with Ctrl+C.");
  });
  function stop() {
    server.close();
    server.closeAllConnections();
  }
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}
