import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import HOOK_SCRIPT from "../../../hook/tokmagotchi-hook.js?raw";

// Installs the tokmagotchi-hook script into ~/.local/bin and registers it
// in ~/.claude/settings.json as a PreToolUse hook.
//
// The hook script is tiny (stdin → HTTP POST → stdout / exit code). We ship
// it as a Node script so the user doesn't need an extra toolchain. The source
// is hook/tokmagotchi-hook.js, inlined here at build time.

export interface InstallResult {
  hookPath: string;
  settingsPath: string;
  addedToSettings: boolean;
}

export function installHook(): InstallResult {
  const binDir = path.join(os.homedir(), ".local", "bin");
  fs.mkdirSync(binDir, { recursive: true });
  const hookPath = path.join(binDir, "tokmagotchi-hook");
  fs.writeFileSync(hookPath, HOOK_SCRIPT, { mode: 0o755 });

  const settingsPath = path.join(os.homedir(), ".claude", "settings.json");
  fs.mkdirSync(path.dirname(settingsPath), { recursive: true });

  let settings: Record<string, unknown> = {};
  if (fs.existsSync(settingsPath)) {
    try {
      settings = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
    } catch {
      // Corrupt settings — don't clobber, bail out.
      return { hookPath, settingsPath, addedToSettings: false };
    }
  }
  const hooks = (settings.hooks ??= {}) as Record<string, unknown>;
  const pre = (hooks.PreToolUse ??= []) as Array<Record<string, unknown>>;

  const already = pre.some((h) => {
    const sub = h.hooks as Array<Record<string, unknown>> | undefined;
    return sub?.some((x) => typeof x.command === "string" && x.command === hookPath);
  });
  if (!already) {
    pre.push({
      matcher: ".*",
      hooks: [{ type: "command", command: hookPath }],
    });
    fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2));
  }

  return { hookPath, settingsPath, addedToSettings: !already };
}

export function uninstallHook(): void {
  const hookPath = path.join(os.homedir(), ".local", "bin", "tokmagotchi-hook");
  if (fs.existsSync(hookPath)) fs.unlinkSync(hookPath);

  const settingsPath = path.join(os.homedir(), ".claude", "settings.json");
  if (!fs.existsSync(settingsPath)) return;
  try {
    const settings = JSON.parse(fs.readFileSync(settingsPath, "utf8")) as {
      hooks?: { PreToolUse?: Array<{ hooks?: Array<{ command?: string }> }> };
    };
    const pre = settings.hooks?.PreToolUse;
    if (!pre) return;
    settings.hooks!.PreToolUse = pre.filter(
      (h) => !h.hooks?.some((x) => x.command === hookPath),
    );
    fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2));
  } catch {
    /* ignore */
  }
}
