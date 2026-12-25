import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "vite";

const root = fileURLToPath(new URL("..", import.meta.url));

const line = (id, output) =>
  JSON.stringify({ type: "assistant", message: { id, usage: { input_tokens: 10, output_tokens: output } } }) + "\n";

async function until(check, what) {
  const deadline = Date.now() + 10_000;
  while (!check()) {
    if (Date.now() > deadline) assert.fail(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 25));
  }
}

test("feeds only new usage, once per response", async (t) => {
  // Point ~ at a temp folder before the module reads it.
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "tokma-logs-"));
  const oldHome = process.env.HOME;
  process.env.HOME = process.env.USERPROFILE = home;
  const outDir = path.join(root, "out/test");
  await build({
    root,
    configFile: false,
    logLevel: "error",
    resolve: { alias: { "@shared": path.join(root, "shared") } },
    build: {
      ssr: "src/main/log-watcher.ts",
      outDir,
      rollupOptions: { output: { entryFileNames: "log-watcher.mjs" } },
    },
  });
  const { LogWatcher } = await import(pathToFileURL(path.join(outDir, "log-watcher.mjs")).href);

  const dir = path.join(home, ".claude/projects/demo");
  fs.mkdirSync(dir, { recursive: true });
  const log = path.join(dir, "old.jsonl");
  fs.writeFileSync(log, line("old", 5000));

  const watcher = new LogWatcher();
  const fed = [];
  watcher.on("feed", (e) => fed.push(e.tokens));
  t.after(() => {
    watcher.stop();
    process.env.HOME = oldHome;
    fs.rmSync(home, { recursive: true, force: true });
  });
  watcher.start();
  await until(() => watcher.ready, "initial scan");

  // One response logged as three lines, with the count growing on the last.
  fs.appendFileSync(log, line("a", 20) + line("a", 20) + line("a", 50));
  await until(() => fed.length >= 2, "response a");
  assert.deepEqual(fed, [30, 30]);

  // A line caught half-written is picked up once it is complete.
  const half = line("b", 90);
  fs.appendFileSync(log, half.slice(0, 40));
  await new Promise((r) => setTimeout(r, 800));
  fs.appendFileSync(log, half.slice(40));
  await until(() => fed.length >= 3, "response b");

  // A session file created after launch is read from the start.
  fs.writeFileSync(path.join(dir, "new.jsonl"), line("c", 40));
  await until(() => fed.length >= 4, "response c");
  assert.deepEqual(fed, [30, 30, 100, 50]);
});
