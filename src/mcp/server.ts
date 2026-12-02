import { execFile } from "node:child_process";
import { createInterface } from "node:readline";
import { extname } from "node:path";
import { fileURLToPath } from "node:url";
import { VERSION } from "../version.ts";
import { TOOLS, inputSchema, validate, type Args, type ToolDef } from "./tools.ts";

/**
 * `gm mcp`: a Model Context Protocol server over stdio (newline-delimited JSON-RPC 2.0), with no
 * SDK dependency. Each tool call runs `gm --json …` as a subprocess and relays its one JSON object.
 * stdout carries protocol messages only; diagnostics go to stderr.
 */

const PROTOCOLS = ["2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25"];
const DEFAULT_PROTOCOL = "2025-06-18";

const INSTRUCTIONS =
  "gasmoney gets testnet tokens into local wallets. Typical flow: create_wallet (or list_wallets) → fund → wait_for_balance. " +
  "fund returns at once. API claims (Coinbase CDP, when the person stored a key) land on their own; browser faucets need the person to solve a CAPTCHA, so tell them which pages opened. " +
  "Private keys never pass through these tools; if the person needs one, they run `gm export <wallet>` themselves.";

/** The CLI entry next to this module: src/cli.ts when run from source, dist/cli.js when built. */
const here = fileURLToPath(import.meta.url);
export const CLI_ENTRY = fileURLToPath(new URL(`../cli${extname(here)}`, import.meta.url));

type Json = Record<string, unknown>;
interface RunResult {
  ok: boolean;
  data: Json;
}

/** Keys that hold secrets. Nothing the CLI emits for these commands should contain one; this is a backstop. */
const SECRET_KEYS = /^(privateKey|secret|mnemonic|seed|passphrase|apiKeySecret)$/i;
function scrub(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(scrub);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).filter(([k]) => !SECRET_KEYS.test(k)).map(([k, x]) => [k, scrub(x)]));
  return v;
}

/** Run `gm --json <argv>` and parse its single JSON object. */
export function runCli(argv: string[], timeoutMs = 60_000): Promise<RunResult> {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [CLI_ENTRY, "--json", ...argv],
      { timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, NO_COLOR: "1" }, encoding: "utf8" },
      (err, stdout, stderr) => {
        let data: Json | undefined;
        try {
          data = JSON.parse(stdout) as Json;
        } catch {
          /* no JSON: a crash or a timeout */
        }
        const killed = !!(err as { killed?: boolean } | null)?.killed;
        if (!err && data) return resolve({ ok: true, data: scrub(data) as Json });
        if (data && !killed) return resolve({ ok: false, data: scrub(data) as Json });
        const tail = stderr.trim().split("\n").slice(-3).join(" | ");
        resolve({
          ok: false,
          data: { title: killed ? `gm ${argv[0]} took longer than ${Math.round(timeoutMs / 1000)}s` : `gm ${argv[0]} failed`, detail: tail || undefined, exitCode: (err as { code?: number } | null)?.code },
        });
      },
    );
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface BalanceRow {
  wallet: string;
  address: string;
  chain: string;
  token: string;
  amount?: string;
  raw?: string;
  error?: string;
}

/** Poll one balance until it rises above a threshold. */
async function waitForBalance(a: Args, progress: (done: number, total: number, message: string) => void): Promise<RunResult> {
  // Without a token, the first read lists the chain's tokens native-first; later reads ask for that one.
  let token = a.token === undefined ? undefined : String(a.token);
  const wallet = a.wallet ? ["--wallet", String(a.wallet)] : [];
  const read = async (): Promise<{ row?: BalanceRow; err?: Json }> => {
    const r = await runCli(["balance", String(a.chain), ...(token ? [token] : []), ...wallet], 30_000);
    if (!r.ok) return { err: r.data };
    const rows = (r.data.balances ?? []) as BalanceRow[];
    return { row: rows[0], err: rows[0]?.error ? { title: rows[0].error } : undefined };
  };

  const timeoutMs = Number(a.timeout_seconds ?? 60) * 1000;
  const started = Date.now();
  const first = await read();
  if (!first.row || first.err) return { ok: false, data: first.err ?? { title: "no balance returned" } };
  token = first.row.token;
  const before = first.row;
  const threshold = a.above !== undefined ? Number(a.above) : undefined;
  if (threshold !== undefined && !Number.isFinite(threshold)) return { ok: false, data: { title: `'above' must be a number, got '${a.above}'` } };
  const arrived = (r: BalanceRow) => (threshold !== undefined ? Number(r.amount) > threshold : BigInt(r.raw ?? "0") > BigInt(before.raw ?? "0"));

  let last = before;
  let lastError: Json | undefined;
  let landed = threshold !== undefined && arrived(before);
  while (!landed && Date.now() - started < timeoutMs) {
    progress(Date.now() - started, timeoutMs, `${token} on ${before.chain}: ${last.amount}`);
    await sleep(Math.min(5000, Math.max(0, timeoutMs - (Date.now() - started))));
    const r = await read();
    if (r.row && !r.err) {
      last = r.row;
      lastError = undefined;
      landed = arrived(last);
    } else lastError = r.err;
  }
  const delta = (BigInt(last.raw ?? "0") - BigInt(before.raw ?? "0")).toString();
  return {
    ok: true,
    data: {
      chain: before.chain,
      token,
      wallet: before.wallet,
      address: before.address,
      before: before.amount,
      after: last.amount,
      deltaRaw: delta,
      arrived: landed,
      waitedSeconds: Math.round((Date.now() - started) / 1000),
      ...(landed ? {} : { hint: "nothing yet; call wait_for_balance again to keep waiting, or check list_faucets for throttles" }),
      ...(lastError ? { lastReadError: lastError.title } : {}),
    },
  };
}

function toolResult(r: RunResult) {
  const text = r.ok
    ? JSON.stringify(r.data, null, 2)
    : [String(r.data.title ?? "failed"), r.data.detail ? `hint: ${String(r.data.detail)}` : "", JSON.stringify(r.data)].filter(Boolean).join("\n");
  return { content: [{ type: "text", text }], structuredContent: r.data, ...(r.ok ? {} : { isError: true }) };
}

const toolList = () =>
  TOOLS.map((t: ToolDef) => ({
    name: t.name,
    title: t.title,
    description: t.description,
    inputSchema: inputSchema(t),
    annotations: { title: t.title, readOnlyHint: !!t.readOnly, openWorldHint: true },
  }));

interface Request {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Json;
}

/** Handle one message; returns the response, or undefined for notifications. Exported for tests. */
export async function handle(msg: Request, send: (m: Json) => void): Promise<Json | undefined> {
  const isRequest = msg.id !== undefined && msg.id !== null;
  const reply = (result: Json) => ({ jsonrpc: "2.0", id: msg.id, result });
  const fail = (code: number, message: string) => ({ jsonrpc: "2.0", id: msg.id ?? null, error: { code, message } });
  if (msg.jsonrpc !== "2.0" || typeof msg.method !== "string") return isRequest ? fail(-32600, "invalid request") : undefined;
  if (!isRequest) return undefined; // notifications/initialized, notifications/cancelled, …

  switch (msg.method) {
    case "initialize": {
      const asked = String(msg.params?.protocolVersion ?? "");
      return reply({
        protocolVersion: PROTOCOLS.includes(asked) ? asked : DEFAULT_PROTOCOL,
        capabilities: { tools: {} },
        serverInfo: { name: "gasmoney", title: "gasmoney", version: VERSION },
        instructions: INSTRUCTIONS,
      });
    }
    case "ping":
      return reply({});
    case "tools/list":
      return reply({ tools: toolList() });
    case "tools/call": {
      const name = msg.params?.name;
      const tool = TOOLS.find((t) => t.name === name);
      if (!tool) return fail(-32602, `unknown tool '${String(name)}'`);
      const v = validate(tool, msg.params?.arguments);
      if (!v.ok) return reply(toolResult({ ok: false, data: { title: `invalid arguments: ${v.error}` } }));
      const token = (msg.params?._meta as Json | undefined)?.progressToken;
      const progress = (done: number, total: number, message: string) => {
        if (token !== undefined) send({ jsonrpc: "2.0", method: "notifications/progress", params: { progressToken: token, progress: done, total, message } });
      };
      const r = tool.name === "wait_for_balance" ? await waitForBalance(v.args, progress) : await runCli(tool.argv!(v.args), tool.timeoutMs);
      return reply(toolResult(r));
    }
    default:
      return fail(-32601, `method not found: ${msg.method}`);
  }
}

/** Serve on stdin/stdout until stdin closes. */
export function serve(): Promise<void> {
  const send = (m: Json) => process.stdout.write(JSON.stringify(m) + "\n");
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  const pending = new Set<Promise<void>>();
  process.stderr.write(`gasmoney MCP server ${VERSION} on stdio\n`);
  rl.on("line", (line) => {
    if (!line.trim()) return;
    let msg: Request;
    try {
      msg = JSON.parse(line) as Request;
    } catch {
      return send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } });
    }
    if (Array.isArray(msg)) return send({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "batches are not supported" } });
    const p = handle(msg, send)
      .then((res) => {
        if (res) send(res);
      })
      .catch((e: unknown) => {
        process.stderr.write(`gm mcp: ${(e as Error).stack ?? String(e)}\n`);
        if (msg.id !== undefined && msg.id !== null) send({ jsonrpc: "2.0", id: msg.id, error: { code: -32603, message: "internal error" } });
      })
      .finally(() => pending.delete(p));
    pending.add(p);
  });
  return new Promise((resolve) => rl.on("close", () => void Promise.allSettled([...pending]).then(() => resolve())));
}
