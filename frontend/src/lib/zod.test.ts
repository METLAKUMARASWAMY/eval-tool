import { expect, test } from "vitest";

test("no form can use zod without our setting, because the security policy forbids generated code", async () => {
  const files = import.meta.glob("/src/**/*.{ts,tsx}", { query: "?raw", import: "default" });
  const wrong = [];
  for (const [path, load] of Object.entries(files)) if (!path.startsWith("/src/lib/zod") && /from "zod/.test((await load()) as string)) wrong.push(path);
  expect(Object.keys(files).length).toBeGreaterThan(50);
  expect(wrong).toEqual([]);
  const { z } = await import("@/lib/zod");
  expect(z.config().jitless).toBe(true);
});
