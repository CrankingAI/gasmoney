import { test } from "node:test";
import assert from "node:assert/strict";
import { checkAll, classify, classifyError, concreteUrl, fingerprint, type HealthFile } from "../scripts/check-faucets.ts";
import type { Faucet } from "../src/faucets/types.ts";

const h = (o: Record<string, string> = {}) => new Headers(o);

test("faucet health: HTTP statuses map to ok / blocked / gone / down", () => {
  assert.equal(classify(200, h()), "ok");
  assert.equal(classify(302, h()), "ok");
  assert.equal(classify(403, h()), "blocked"); // bot protection: can't tell
  assert.equal(classify(429, h()), "blocked");
  assert.equal(classify(404, h()), "gone");
  assert.equal(classify(410, h()), "gone");
  assert.equal(classify(503, h({ server: "cloudflare" })), "blocked");
  assert.equal(classify(503, h()), "down");
  assert.equal(classify(502, h()), "down");
  const dns = Object.assign(new Error("fetch failed"), { cause: { code: "ENOTFOUND" } });
  assert.deepEqual(classifyError(dns), { status: "gone", error: "ENOTFOUND" });
  const slow = Object.assign(new Error("timed out"), { name: "TimeoutError" });
  assert.deepEqual(classifyError(slow), { status: "down", error: "TIMEOUT" });
});

test("faucet health: URL templates get placeholder values", () => {
  assert.equal(concreteUrl("https://x.test/{chain}/{address}"), "https://x.test/base-sepolia/0x000000000000000000000000000000000000dEaD");
  assert.equal(concreteUrl("https://x.test/{chain}", "op-sepolia"), "https://x.test/op-sepolia");
});

test("faucet health: each URL is probed once; only failing per-chain pages are kept", async () => {
  const faucets = [
    { id: "a", name: "A", url: "https://a.test/", urlByChain: { "base-sepolia": "https://a.test/base", "op-sepolia": "https://a.test/op" }, drips: [], requires: [], friction: 1 },
    { id: "b", name: "B", url: "https://a.test/", drips: [], requires: [], friction: 1 },
  ] as Faucet[];
  const seen: string[] = [];
  const fake = (async (url: string) => {
    seen.push(url);
    return new Response("", { status: url.endsWith("/op") ? 404 : 200 });
  }) as unknown as typeof fetch;
  const r = await checkAll(faucets, fake);
  assert.deepEqual(seen.sort(), ["https://a.test/", "https://a.test/base", "https://a.test/op"]);
  assert.equal(r.results.a!.status, "ok");
  assert.deepEqual(Object.keys(r.results.a!.pages ?? {}), ["op-sepolia"]);
  assert.equal(r.results.b!.pages, undefined);
});

test("faucet health: a change in timing alone is not a change", () => {
  const a: HealthFile = { checked: "2026-12-01T00:00:00Z", results: { x: { url: "u", status: "ok", http: 200, ms: 120 } } };
  const b: HealthFile = { checked: "2026-12-02T00:00:00Z", results: { x: { url: "u", status: "ok", http: 200, ms: 900 } } };
  const c: HealthFile = { checked: "2026-12-02T00:00:00Z", results: { x: { url: "u", status: "down", error: "TIMEOUT" } } };
  assert.equal(fingerprint(a), fingerprint(b));
  assert.notEqual(fingerprint(a), fingerprint(c));
});
