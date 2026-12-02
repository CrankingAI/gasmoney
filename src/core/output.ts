import { styleText } from "node:util";

let jsonMode = false;
export const setJson = (on: boolean) => {
  jsonMode = on;
};
export const isJson = () => jsonMode;

const tty = process.stderr.isTTY && !process.env.NO_COLOR;
type Style = Parameters<typeof styleText>[0];
const paint = (s: Style, t: string) => (tty ? styleText(s, t) : t);

export const c = {
  dim: (t: string) => paint("dim", t),
  bold: (t: string) => paint("bold", t),
  green: (t: string) => paint("green", t),
  red: (t: string) => paint("red", t),
  yellow: (t: string) => paint("yellow", t),
  cyan: (t: string) => paint("cyan", t),
};

/** Human-facing text. Goes to stdout normally; suppressed in --json mode so stdout stays one JSON object. */
export function say(text = ""): void {
  if (!jsonMode) process.stdout.write(text + "\n");
}

/** Progress and diagnostics. Always stderr, so it never pollutes piped output. */
export function note(text: string): void {
  process.stderr.write(text + "\n");
}

/** Print exactly one JSON object on stdout. */
export function emitJson(obj: unknown): void {
  process.stdout.write(JSON.stringify(obj, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2) + "\n");
}

/** Left-aligned table. */
export function table(rows: string[][], header?: string[]): string {
  const all = header ? [header, ...rows] : rows;
  // eslint-disable-next-line no-control-regex
  const visible = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, "").length;
  const widths: number[] = [];
  for (const r of all) r.forEach((cell, i) => (widths[i] = Math.max(widths[i] ?? 0, visible(cell))));
  const line = (r: string[]) =>
    r.map((cell, i) => (i === r.length - 1 ? cell : cell + " ".repeat((widths[i] ?? 0) - visible(cell)))).join("  ");
  const out = all.map(line);
  if (header) out.splice(1, 0, c.dim(widths.map((w) => "─".repeat(w)).join("  ")));
  return out.join("\n");
}

const FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

export interface Spinner {
  update(text: string): void;
  /** Print a permanent line above the spinner. */
  log(line: string): void;
  stop(final?: string): void;
}

/** A stderr spinner; a no-op line logger when stderr is not a TTY or in --json mode. */
export function spinner(text: string): Spinner {
  if (!process.stderr.isTTY || jsonMode) {
    return { update() {}, log: (l) => !jsonMode && note(l), stop: (f) => f && !jsonMode && note(f) };
  }
  let i = 0;
  let current = text;
  const draw = () => process.stderr.write(`\r\x1b[2K${c.cyan(FRAMES[i++ % FRAMES.length]!)} ${current}`);
  draw();
  const t = setInterval(draw, 90);
  return {
    update(next) {
      current = next;
    },
    log(line) {
      process.stderr.write(`\r\x1b[2K${line}\n`);
      draw();
    },
    stop(final) {
      clearInterval(t);
      process.stderr.write("\r\x1b[2K");
      if (final) note(final);
    },
  };
}

/** Redact a secret: recognizable prefix, suffix and length, never the value. */
export function redact(secret: string): string {
  if (secret.length <= 10) return `[${secret.length} chars]`;
  return `${secret.slice(0, 4)}…${secret.slice(-2)} (${secret.length} chars)`;
}

export function ago(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 90) return `${s}s`;
  const m = Math.round(s / 60);
  if (m < 90) return `${m}m`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h}h`;
  return `${Math.round(h / 24)}d`;
}
