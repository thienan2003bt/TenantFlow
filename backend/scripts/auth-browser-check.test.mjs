import assert from "node:assert/strict";
import test from "node:test";
import request from "supertest";
import { createAuthBrowserCheckServer } from "./auth-browser-check.mjs";

test("serves the browser document with query parameters and external assets", async () => {
  const response = await request(createAuthBrowserCheckServer())
    .get("/?apiPort=14401")
    .expect(200)
    .expect("Content-Type", /text\/html/)
    .expect("Cache-Control", "no-store");
  assert.match(response.text, /href="\/styles.css"/);
  assert.match(response.text, /src="\/app.js" defer/);
});

test("serves JavaScript and CSS with browser-compatible media types and no-store", async () => {
  const server = createAuthBrowserCheckServer();
  await request(server)
    .get("/app.js")
    .expect(200)
    .expect("Content-Type", /text\/javascript/)
    .expect("Cache-Control", "no-store");
  await request(server)
    .get("/styles.css")
    .expect(200)
    .expect("Content-Type", /text\/css/)
    .expect("Cache-Control", "no-store");
});

test("HEAD returns asset headers without a response body", async () => {
  const response = await request(createAuthBrowserCheckServer())
    .head("/app.js")
    .expect(200)
    .expect("Content-Type", /text\/javascript/)
    .expect("Cache-Control", "no-store");
  assert.equal(response.text, undefined);
});

test("does not expose environment, source or traversal paths", async () => {
  const server = createAuthBrowserCheckServer();
  for (const path of ["/.env", "/auth-browser-check.mjs", "/%2e%2e/.env", "/missing"]) {
    await request(server).get(path).expect(404).expect("Cache-Control", "no-store").expect("Not found.");
  }
});

test("rejects writes to the read-only asset server", async () => {
  await request(createAuthBrowserCheckServer())
    .post("/")
    .send({})
    .expect(405)
    .expect("Allow", "GET, HEAD")
    .expect("Method not allowed.");
});
