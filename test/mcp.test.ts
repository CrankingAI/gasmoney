import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

const ROOT = join(import.meta.dirname, "..");
const CLI = join(ROOT, "src", "cli.ts");
const DEAD = "0x000000000000000000000000000000000000dEaD";

type Msg = { id?: number | null; result?: any; error?: { code: number; message: string } };

/** Start `gm mcp`, send requests, collect responses by id. Offline only: no balance/fund calls. */
function server() {
  const home = mkdtempSync(join(tmpdir(), "gm-mcp-"));
  const child = spawn(process.execPath, [CLI, "mcp"], { env: { ...process.env, GASMONEY_HOME: home }, stdio: ["pipe", "pipe", "ignore"] });
  const waiting = new Map<number | null, (m: Msg) => void>();
  const stray: string[] = [];
  createInterface({ input: child.stdout }).on("line", (line) => {
    let m: Msg;
    try {
      m = JSON.parse(line);
    } catch {
      stray.push(line); // anything on stdout that isn't JSON-RPC breaks the protocol
      return;
    }
    waiting.get(m.id ?? null)?.(m);
  });
  let next = 1;
  const call = (method: string, params?: object): Promise<Msg> => {
    const id = next++;
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    return new Promise((r) => waiting.set(id, r));
  };
  const raw = (line: string): Promise<Msg> => {
    child.stdin.write(line + "\n");
    return new Promise((r) => waiting.set(null, r));
  };
  const close = () => new Promise<void>((r) => (child.on("exit", () => r()), child.stdin.end()));
  return { call, raw, close, stray };
}

test("gm mcp: handshake, tools, wallet creation without secrets, and argument checks", async () => {
  const s = server();
  try {
    const init = await s.call("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "0" } });
    assert.equal(init.result.protocolVersion, "2025-06-18");
    assert.equal(init.result.serverInfo.name, "gasmoney");
    assert.deepEqual(init.result.capabilities, { tools: {} });
    const odd = await s.call("initialize", { protocolVersion: "1999-01-01" });
    assert.equal(odd.result.protocolVersion, "2025-06-18");

    const list = await s.call("tools/list");
    const names = list.result.tools.map((t: { name: string }) => t.name).sort();
    assert.deepEqual(names, [
      "create_wallet", "doctor", "fund", "get_balance", "history", "list_chains", "list_faucets",
      "list_wallets", "record_throttle", "wait_for_balance", "watch_address",
    ]);
    assert.ok(!names.some((n: string) => /export|key/i.test(n)), "no tool hands out keys");
    for (const t of list.result.tools) assert.equal(t.inputSchema.type, "object", t.name);

    const chains = await s.call("tools/call", { name: "list_chains", arguments: {} });
    assert.ok(!chains.result.isError);
    assert.ok(chains.result.structuredContent.chains.some((c: { slug: string }) => c.slug === "base-sepolia"));
    assert.equal(chains.result.content[0].type, "text");

    const made = await s.call("tools/call", { name: "create_wallet", arguments: { chain: "base-sepolia", plain: true, name: "mcp-test" } });
    assert.ok(!made.result.isError, JSON.stringify(made.result));
    assert.match(made.result.structuredContent.wallet.address, /^0x[0-9a-fA-F]{40}$/);
    const text = JSON.stringify(made.result);
    assert.ok(!/privateKey|secret|mnemonic/i.test(text), "no secret field in the response");
    assert.ok(!/0x[0-9a-fA-F]{64}/.test(text), "no 32-byte hex (a private key) in the response");

    const watched = await s.call("tools/call", { name: "watch_address", arguments: { target: "evm", address: DEAD, name: "dead" } });
    assert.equal(watched.result.structuredContent.wallet.address.toLowerCase(), DEAD.toLowerCase());
    const wallets = await s.call("tools/call", { name: "list_wallets", arguments: {} });
    assert.deepEqual(wallets.result.structuredContent.wallets.map((w: { name: string }) => w.name).sort(), ["dead", "mcp-test"]);

    const flag = await s.call("tools/call", { name: "list_faucets", arguments: { chain: "--all" } });
    assert.equal(flag.result.isError, true);
    assert.match(flag.result.structuredContent.title, /must not start with '-'/);
    const extra = await s.call("tools/call", { name: "list_chains", arguments: { evil: true } });
    assert.equal(extra.result.isError, true);
    const missing = await s.call("tools/call", { name: "fund", arguments: {} });
    assert.match(missing.result.structuredContent.title, /'chain' is required/);

    const bad = await s.call("tools/call", { name: "list_chains", arguments: { all: "yes" } });
    assert.equal(bad.result.isError, true);
    const cliError = await s.call("tools/call", { name: "list_faucets", arguments: { chain: "no-such-chain" } });
    assert.equal(cliError.result.isError, true);
    assert.equal(typeof cliError.result.structuredContent.title, "string");

    assert.equal((await s.call("tools/call", { name: "export", arguments: { wallet: "mcp-test" } })).error?.code, -32602);
    assert.equal((await s.call("no/such/method")).error?.code, -32601);
    assert.deepEqual((await s.call("ping")).result, {});
    assert.equal((await s.raw("{not json")).error?.code, -32700);
  } finally {
    await s.close();
  }
  assert.deepEqual(s.stray, [], "stdout carries JSON-RPC only");
});

test("the plugin's copy of the skill matches skills/gasmoney/SKILL.md", () => {
  assert.equal(readFileSync(join(ROOT, "plugin", "skills", "gasmoney", "SKILL.md"), "utf8"), readFileSync(join(ROOT, "skills", "gasmoney", "SKILL.md"), "utf8"));
  const mcp = JSON.parse(readFileSync(join(ROOT, "plugin", ".mcp.json"), "utf8"));
  assert.deepEqual(mcp.mcpServers.gasmoney.args.slice(-2), ["gasmoney", "mcp"]);
});
