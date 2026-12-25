# tokmagotchi-hook

The Claude Code `PreToolUse` hook script. When a user asks Claude to use a tool (Write, Bash, Edit, etc.) this script intercepts, forwards the request to the Tokmagotchi desktop app's local server on port 27182, and returns the decision as its exit code: `0` for allow, `2` for deny (the only code Claude Code treats as blocking).

The Tokmagotchi desktop app's Settings panel installs this automatically. To install manually:

```bash
cp hook/tokmagotchi-hook.js ~/.local/bin/tokmagotchi-hook
chmod +x ~/.local/bin/tokmagotchi-hook
```

Then register it in `~/.claude/settings.json`:

```json
{
  "hooks": {
    "PreToolUse": [{
      "matcher": ".*",
      "hooks": [{ "type": "command", "command": "/home/<you>/.local/bin/tokmagotchi-hook" }]
    }]
  }
}
```

If the desktop app isn't running, the hook fails fast with exit code `2` and Claude Code blocks the tool. That's the intended fail-safe: no pet, no tool. To use Claude Code without the pet, uninstall the hook from the Settings panel first.
