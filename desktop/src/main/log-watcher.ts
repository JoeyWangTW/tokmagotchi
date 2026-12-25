import { EventEmitter } from "events";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import chokidar, { FSWatcher } from "chokidar";
import type { FeedEvent } from "@shared/types";
import { TOKEN_FEED_LARGE_THRESHOLD } from "@shared/constants";

// Claude Code writes newline-delimited JSON logs under
//   ~/.claude/projects/<project-hash>/logs/*.jsonl
// We tail every .jsonl in that tree and emit a FeedEvent for each entry that
// has a `usage` field. History that predates launch is skipped, and a response
// logged over several lines (one per content block) is only counted once.

const CLAUDE_DIR = path.join(os.homedir(), ".claude", "projects");

interface ClaudeUsage {
  input_tokens?: number;
  output_tokens?: number;
  cache_creation_input_tokens?: number;
  cache_read_input_tokens?: number;
  model?: string;
}

interface ClaudeLogEntry {
  type?: string;
  timestamp?: string;
  usage?: ClaudeUsage;
  message?: { id?: string; usage?: ClaudeUsage; model?: string };
}

export class LogWatcher extends EventEmitter {
  private watcher?: FSWatcher;
  private offsets = new Map<string, number>();
  private counted = new Map<string, number>(); // message id -> tokens already fed
  private queue: Promise<void> = Promise.resolve();
  private ready = false;

  start(): void {
    if (this.watcher) return;
    if (!fs.existsSync(CLAUDE_DIR)) {
      console.warn(`[log-watcher] ${CLAUDE_DIR} not found — is Claude Code installed?`);
      return;
    }
    this.watcher = chokidar.watch(path.join(CLAUDE_DIR, "**/*.jsonl"), {
      persistent: true,
      ignoreInitial: false,
      awaitWriteFinish: { stabilityThreshold: 200, pollInterval: 100 },
    });

    this.watcher.on("add", (file, stats) => {
      // Files found by the initial scan are old usage: start at their end.
      if (!this.ready) this.offsets.set(file, stats?.size ?? fs.statSync(file).size);
      else this.enqueue(file);
    });
    this.watcher.on("change", (file) => this.enqueue(file));
    this.watcher.on("ready", () => (this.ready = true));
    console.log(`[log-watcher] watching ${CLAUDE_DIR}`);
  }

  stop(): void {
    this.watcher?.close();
    this.watcher = undefined;
    this.ready = false;
  }

  // One read at a time, so overlapping events can't read the same bytes twice.
  private enqueue(file: string) {
    this.queue = this.queue.then(() => this.readNew(file));
  }

  private async readNew(file: string) {
    try {
      const stat = await fs.promises.stat(file);
      const last = this.offsets.get(file) ?? 0;
      if (stat.size <= last) {
        // File was truncated or unchanged — reset if truncated.
        if (stat.size < last) this.offsets.set(file, 0);
        return;
      }
      // `end` is inclusive.
      const stream = fs.createReadStream(file, { start: last, end: stat.size - 1 });
      const chunks: Buffer[] = [];
      for await (const chunk of stream) chunks.push(chunk as Buffer);
      const data = Buffer.concat(chunks);
      // Leave a half-written last line for the next read.
      const complete = data.lastIndexOf("\n") + 1;
      this.offsets.set(file, last + complete);

      const lines = data.subarray(0, complete).toString("utf8").split("\n").filter((l) => l.trim());
      for (const line of lines) {
        let entry: ClaudeLogEntry;
        try {
          entry = JSON.parse(line);
        } catch {
          continue;
        }
        const usage = entry.usage ?? entry.message?.usage;
        if (!usage) continue;
        const input = usage.input_tokens ?? 0;
        const output = usage.output_tokens ?? 0;
        const id = entry.message?.id;
        const seen = id ? this.counted.get(id) ?? 0 : 0;
        const total = input + output - seen;
        if (total <= 0) continue;
        if (id) this.counted.set(id, seen + total);
        const event: FeedEvent = {
          type: "token",
          size: total > TOKEN_FEED_LARGE_THRESHOLD ? "large" : "small",
          tokens: total,
          model: usage.model ?? entry.message?.model,
          timestamp: entry.timestamp ?? new Date().toISOString(),
        };
        this.emit("feed", event);
      }
    } catch (err) {
      console.error(`[log-watcher] read ${file} failed`, err);
    }
  }
}
