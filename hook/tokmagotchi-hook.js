#!/usr/bin/env node
// tokmagotchi-hook — Claude Code PreToolUse hook.
//
// Installed by the Tokmagotchi desktop app to ~/.local/bin, registered via
// ~/.claude/settings.json. Standalone copy lives here for manual install:
//
//   cp hook/tokmagotchi-hook.js ~/.local/bin/tokmagotchi-hook
//   chmod +x ~/.local/bin/tokmagotchi-hook
//
// Reads a PreToolUse JSON payload on stdin, forwards it to the local hook
// server at 127.0.0.1:27182/permission, and converts the device's allow /
// deny decision into a 0 / 2 exit code. Claude Code only blocks the tool on
// exit code 2 (with the reason on stderr); any other non-zero code is a
// non-blocking error and the tool still runs.
//
// The desktop app's installer (desktop/src/main/installer.ts) bundles this
// file, so this is the only copy to edit.

const http = require("http");

const HOOK_SERVER_PORT = 27182;

function readStdin() {
  return new Promise((resolve) => {
    let data = "";
    process.stdin.on("data", (c) => (data += c));
    process.stdin.on("end", () => resolve(data));
  });
}

function deny(reason) {
  process.stderr.write(`Tokmagotchi: ${reason}\n`);
  process.exitCode = 2;
}

function uuid() {
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

(async () => {
  const raw = await readStdin();
  let payload = {};
  try { payload = JSON.parse(raw); } catch { /* allow empty */ }

  const body = JSON.stringify({
    id: payload.id || uuid(),
    tool: payload.tool_name || payload.tool || "unknown",
    path: payload.tool_input?.file_path || payload.path,
    command: payload.tool_input?.command || payload.command,
    timestamp: new Date().toISOString(),
  });

  const req = http.request({
    hostname: "127.0.0.1",
    port: HOOK_SERVER_PORT,
    path: "/permission",
    method: "POST",
    headers: {
      "content-type": "application/json",
      "content-length": Buffer.byteLength(body),
    },
  }, (res) => {
    let chunks = "";
    res.on("data", (c) => (chunks += c));
    res.on("end", () => {
      let resp;
      try { resp = JSON.parse(chunks); } catch { /* handled below */ }
      if (resp?.decision === "allow") return;
      if (resp?.decision !== "deny") {
        deny("unexpected reply from the desktop app, denying.");
      } else if (resp.decidedBy === "timeout") {
        deny("no answer from the device, denying.");
      } else {
        deny("denied on the device.");
      }
    });
  });
  req.on("error", () => deny("desktop app is not reachable, denying."));
  req.write(body);
  req.end();
})();
