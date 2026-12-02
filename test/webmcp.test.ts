// Runs the site's real webmcp.js against a fake browser: a model context that records
// registrations, and a fetch that serves the built catalog.json and a fake RPC.
import { after, before, mock, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { buildSite, originTrials, webmcpTools } from "../site/build.ts";

type Tool = { name: string; description: string; inputSchema: { required?: string[]; properties: Record<string, unknown> }; execute: (args?: unknown, ctx?: unknown) => Promise<any> };

const out = mkdtempSync(join(tmpdir(), "gm-webmcp-"));
buildSite(out, { now: new Date("2026-12-01T12:00:00Z"), healthFile: join(out, "none.json") });
const catalog = readFileSync(join(out, "catalog.json"), "utf8");

const registered: Tool[] = [];
const bridged: Tool[] = [];
const events: { type: string; detail: any }[] = [];
const rpcCalls: { url: string; method: string; signal?: AbortSignal }[] = [];
let rpcResult: unknown = "0x0";
const saved: Record<string, PropertyDescriptor | undefined> = {};

function stub(name: string, value: unknown) {
  saved[name] = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
}

before(async () => {
  stub("window", globalThis);
  stub("location", new URL("https://gasmoney.test/"));
  stub("document", {
    modelContext: { registerTool: async (t: Tool) => void registered.push(t) },
    getElementById: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    dispatchEvent(e: CustomEvent) {
      events.push({ type: e.type, detail: e.detail });
      return true;
    },
  });
  // A separate registry, as a bridge extension injects: tools must land in both.
  stub("navigator", { modelContext: { registerTool: async (t: Tool) => void bridged.push(t) } });
  stub("fetch", async (url: string, init?: { body?: string; signal?: AbortSignal }) => {
    if (url === "catalog.json") return new Response(catalog, { status: 200 });
    const { method } = JSON.parse(init!.body!);
    rpcCalls.push({ url, method, signal: init?.signal });
    if (init?.signal?.aborted) throw new DOMException("aborted", "AbortError");
    return Response.json({ jsonrpc: "2.0", id: 1, result: rpcResult });
  });
  stub("console", { ...console, log() {} }); // silence the DevTools banner
  mock.timers.enable({ apis: ["setInterval"] }); // the ~10 s watch for late contexts, stepped by hand
  await import(pathToFileURL(join(out, "webmcp.js")).href);
  for (let i = 0; i < 50 && !events.some((e) => e.type === "gasmoney:webmcp-ready"); i++) await new Promise((r) => setTimeout(r, 10));
});

after(() => {
  mock.timers.reset();
  for (const [name, d] of Object.entries(saved)) {
    if (d) Object.defineProperty(globalThis, name, d);
    else delete (globalThis as Record<string, unknown>)[name];
  }
});

test("a model context injected late still gets every tool", async () => {
  const late: Tool[] = [];
  const nav = (globalThis as any).navigator;
  const before = nav.modelContext;
  nav.modelContext = { registerTool: async (t: Tool) => void late.push(t) };
  mock.timers.tick(250);
  for (let i = 0; i < 20 && late.length < 5; i++) await new Promise((r) => setImmediate(r));
  assert.equal(late.length, webmcpTools().length);
  assert.ok(events.some((e) => e.type === "gasmoney:webmcp-registered" && e.detail.where === "navigator.modelContext"));
  nav.modelContext = before;
  mock.timers.tick(250 * 40); // run out the watch
});

const tool = (name: string) => registered.find((t) => t.name === name)!;

test("every tool registers into document.modelContext and a separate navigator.modelContext", () => {
  const names = webmcpTools().map((t) => t.name);
  assert.deepEqual(registered.map((t) => t.name), names);
  assert.deepEqual(bridged.map((t) => t.name), names);
  assert.equal(names.length, 5);
  const ready = events.find((e) => e.type === "gasmoney:webmcp-ready");
  assert.equal(ready?.detail.registered, true);
  for (const t of registered) {
    assert.ok(t.description.length > 40, t.name);
    assert.equal(typeof t.execute, "function");
    for (const k of t.inputSchema.required ?? []) assert.ok(k in t.inputSchema.properties, `${t.name}.${k}`);
  }
});

test("find_faucets returns plain values, easiest first, with the address filled in", async () => {
  const addr = "0x" + "a".repeat(40);
  const r = await tool("find_faucets").execute({ chain: "base-sepolia", token: "usdc", address: addr });
  assert.equal(r.ok, true);
  assert.equal(r.token.symbol, "USDC");
  assert.ok(r.faucets.length > 0);
  assert.ok(r.faucets.some((f: { id: string }) => f.id === "circle"));
  const frictions = r.faucets.map((f: { friction: number }) => f.friction);
  assert.deepEqual(frictions, [...frictions].sort((a, b) => a - b));
  assert.ok(r.faucets.every((f: { url?: string }) => !f.url || f.url.startsWith("https://")));
  assert.equal(JSON.parse(JSON.stringify(r)).ok, true, "JSON-serializable, no MCP envelope");
  assert.equal(r.content, undefined);
});

test("caller-fixable mistakes come back as values, never thrown", async () => {
  const unknown = await tool("find_faucets").execute({ chain: "base-sepoila" });
  assert.equal(unknown.ok, false);
  assert.match(unknown.error, /list_testnets/);
  const mainnet = await tool("find_faucets").execute({ chain: "base" });
  assert.equal(mainnet.ok, false);
  assert.match(mainnet.error, /mainnet/);
  const badToken = await tool("get_balance").execute({ chain: "base-sepolia", token: "DOGE", address: "0x" + "1".repeat(40) });
  assert.match(badToken.error, /USDC/);
  const badAddr = await tool("get_balance").execute({ chain: "solana-devnet", address: "0x" + "1".repeat(40) });
  assert.match(badAddr.error, /Solana/);
  const noArgs = await tool("get_balance").execute(undefined);
  assert.equal(noArgs.ok, false);
  const noPage = await tool("watch_address").execute({ chain: "base-sepolia", address: "0x" + "1".repeat(40) });
  assert.equal(noPage.ok, false, "no page form in this fake DOM");
});

test("get_balance reads the RPC, returns an exact decimal, and honors the stop signal", async () => {
  rpcResult = "0x" + (1_500_000n).toString(16); // 1.5 USDC (6 decimals)
  const addr = "0x" + "b".repeat(40);
  const r = await tool("get_balance").execute({ chain: "base-sepolia", token: "USDC", address: addr });
  assert.equal(r.ok, true);
  assert.equal(r.balance, "1.5");
  assert.equal(r.baseUnits, "1500000");
  assert.equal(rpcCalls.at(-1)!.method, "eth_call");

  const stop = new AbortController();
  stop.abort();
  const cancelled = await tool("get_balance").execute({ chain: "base-sepolia", address: addr }, { signal: stop.signal });
  assert.equal(cancelled.ok, false);
  assert.equal(cancelled.cancelled, true);
});

test("every call is announced by tool name only, never its arguments", () => {
  const calls = events.filter((e) => e.type === "gasmoney:webmcp-call");
  assert.ok(calls.length >= 5);
  for (const c of calls) assert.deepEqual(Object.keys(c.detail).sort(), ["at", "source", "tool"]);
  assert.ok(calls.every((c) => c.detail.source === "agent"));
});

test("list_testnets filters, and get_gasmoney_info carries the install commands", async () => {
  const sol = await tool("list_testnets").execute({ query: "solana" });
  assert.ok(sol.testnets.length >= 1);
  assert.ok(sol.testnets.every((t: { family: string }) => t.family === "solana"));
  const info = await tool("get_gasmoney_info").execute({});
  assert.match(info.install.mcpServer, /npx -y gasmoney mcp/);
  assert.match(info.install.githubAction, /CrankingAI\/gasmoney@v1/);
});

test("llms.txt and the page list exactly the registered tools; origin-trial tokens are current", () => {
  const llms = readFileSync(join(out, "llms.txt"), "utf8");
  const html = readFileSync(join(out, "index.html"), "utf8");
  for (const t of webmcpTools()) {
    assert.match(llms, new RegExp(`^- ${t.name}: `, "m"));
    assert.ok(html.includes(`data-tool="${t.name}"`), t.name);
  }
  const trials = originTrials();
  for (const t of trials) {
    assert.ok(["chrome", "edge"].includes(t.browser), t.browser);
    assert.ok(Date.parse(t.expires) > Date.now(), `${t.browser} token for ${t.origin} expired ${t.expires}`);
  }
  const perBrowser = new Set(trials.map((t) => `${t.browser} ${t.origin}`));
  assert.equal(perBrowser.size, trials.length, "one token per browser and origin");
});
