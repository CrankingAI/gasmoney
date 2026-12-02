import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildSite, esc, safeHref } from "../site/build.ts";

const NOW = new Date("2026-12-01T12:00:00Z");

function build(healthFile?: string) {
  const out = mkdtempSync(join(tmpdir(), "gm-site-"));
  const files = buildSite(out, { now: NOW, healthFile: healthFile ?? join(out, "no-such-health.json") });
  const read = (f: string) => readFileSync(join(out, f), "utf8");
  return { out, files, read };
}

test("site build writes every file, and catalog.json carries chains and faucets", () => {
  const { out, files, read } = build();
  for (const f of ["index.html", "app.js", "lib.js", "webmcp.js", "webmcp-status.js", "catalog.json", "llms.txt", "favicon.svg", "health.txt"]) {
    assert.ok(files.includes(f), f);
    assert.ok(existsSync(join(out, f)), f);
  }
  const cat = JSON.parse(read("catalog.json"));
  assert.equal(cat.generatedAt, NOW.toISOString());
  assert.ok(cat.faucets.length > 10);
  const base = cat.chains.find((c: { slug: string }) => c.slug === "base-sepolia");
  assert.equal(base.chainId, 84532);
  assert.ok(base.tokens.some((t: { symbol: string; address: string }) => t.symbol === "USDC" && /^0x[0-9a-fA-F]{40}$/.test(t.address)));
  assert.equal(cat.health, null);
  assert.equal(read("health.txt"), "OK\n");
  assert.match(read("llms.txt"), /^# gasmoney/);
});

test("every faucet in catalog.json appears in index.html, and catalog text is escaped", () => {
  const { read } = build();
  const html = read("index.html");
  for (const f of JSON.parse(read("catalog.json")).faucets as { id: string }[]) assert.ok(html.includes(`data-faucet="${f.id}"`), f.id);
  const scripts = html.match(/<script[^>]*>/g) ?? [];
  assert.deepEqual(scripts, ['<script type="module" src="app.js">', '<script type="module" src="webmcp-status.js">', '<script type="module" src="webmcp.js">'], "external module scripts only (the CSP has no 'unsafe-inline')");
  assert.doesNotMatch(html, /\son[a-z]+=/i, "no inline event handlers (the CSP blocks them)");
  assert.equal(esc(`<script>alert("x")</script>&'`), "&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;&amp;&#39;");
  assert.equal(safeHref("javascript:alert(1)"), undefined);
  assert.equal(safeHref('https://x.test/"><script>'), undefined);
  assert.equal(safeHref("https://faucet.circle.com/"), "https://faucet.circle.com/");
});

test("link-check results show as markers when data/faucet-health.json exists", () => {
  const dir = mkdtempSync(join(tmpdir(), "gm-health-"));
  const file = join(dir, "faucet-health.json");
  writeFileSync(
    file,
    JSON.stringify({
      checked: "2026-11-30T03:00:00Z",
      results: {
        circle: { url: "https://faucet.circle.com/", status: "ok", http: 200 },
        cdp: { url: "https://portal.cdp.coinbase.com/products/faucet", status: "blocked", http: 403 },
        alchemy: { url: "https://x", status: "bogus" },
      },
    }),
  );
  const { read } = build(file);
  const html = read("index.html");
  assert.match(html, /reachable/);
  assert.match(html, /bot-blocked/);
  assert.match(html, /2026-11-30/);
  const cat = JSON.parse(read("catalog.json"));
  assert.equal(cat.health.results.circle.status, "ok");
  assert.equal(cat.health.results.alchemy, undefined, "unknown statuses are dropped");
});
