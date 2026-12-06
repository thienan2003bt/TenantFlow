import { existsSync } from "node:fs";
import { pathToFileURL } from "node:url";
import path from "node:path";
import { expect } from "vitest";

const frontendRoot: string = process.cwd();

/** Loads only real production code and gives each red test a specific missing-file diagnosis. */
export async function subject<T>(relativePath: string): Promise<T> {
  const target: string = path.resolve(frontendRoot, relativePath);
  expect(existsSync(target), `TDD red: implement frontend/${relativePath}; do not replace this test with a stub.`).toBe(
    true,
  );
  const specifier: string = pathToFileURL(target).href;
  return (await import(/* @vite-ignore */ specifier)) as T;
}
