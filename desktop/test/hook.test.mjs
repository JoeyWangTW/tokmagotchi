import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

const source = fs.readFileSync(new URL("../../hook/tokmagotchi-hook.js", import.meta.url), "utf8");
const PORT_LINE = "const HOOK_SERVER_PORT = 27182;";

// Runs the hook against a throwaway server (the real port may be in use).
// `reply` is the raw response body, or null for "desktop app not running".
async function runHook(t, reply) {
  const received = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      received.push(JSON.parse(body));
      res.end(reply);
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();
  if (reply === null) await new Promise((r) => server.close(r));
  else t.after(() => server.close());

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tokma-hook-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  assert.ok(source.includes(PORT_LINE));
  const script = path.join(dir, "hook.js");
  fs.writeFileSync(script, source.replace(PORT_LINE, `const HOOK_SERVER_PORT = ${port};`));

  const child = spawn(process.execPath, [script]);
  let stderr = "";
  child.stderr.on("data", (c) => (stderr += c));
  child.stdin.end(JSON.stringify({ tool_name: "Bash", tool_input: { command: "ls" } }));
  const code = await new Promise((r) => child.on("close", r));
  return { code, stderr, received };
}

test("allow exits 0 and forwards the tool call", async (t) => {
  const { code, received } = await runHook(t, JSON.stringify({ decision: "allow", decidedBy: "device" }));
  assert.equal(code, 0);
  assert.equal(received[0].tool, "Bash");
  assert.equal(received[0].command, "ls");
});

for (const [name, reply] of [
  ["deny on the device", JSON.stringify({ decision: "deny", decidedBy: "device" })],
  ["timeout", JSON.stringify({ decision: "deny", decidedBy: "timeout" })],
  ["malformed reply", "not json"],
  ["desktop app not running", null],
]) {
  test(`${name} exits 2 with a reason, so Claude Code blocks the tool`, async (t) => {
    const { code, stderr } = await runHook(t, reply);
    assert.equal(code, 2);
    assert.match(stderr, /Tokmagotchi: /);
  });
}
