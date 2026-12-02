import { test } from "node:test";
import assert from "node:assert/strict";
import { getAddress } from "viem";
import { allChains, findChain, findToken } from "../src/chains/registry.ts";
import { solana } from "../src/chains/solana.ts";
import { evm } from "../src/chains/evm.ts";
import { b58decode, b58encode } from "../src/chains/base58.ts";
import { allFaucets } from "../src/faucets/registry.ts";
import { normalizeArgv } from "../src/core/argv.ts";

test("every curated EVM token address is checksummed exactly", () => {
  for (const ch of allChains().filter((c) => c.curated && c.family === "evm")) {
    for (const t of ch.tokens) assert.equal(getAddress(t.address!), t.address, `${ch.slug} ${t.symbol}`);
  }
});

test("every curated Solana mint is a 32-byte base58 key", () => {
  for (const ch of allChains().filter((c) => c.family === "solana")) {
    for (const t of ch.tokens) assert.ok(solana.isAddress(t.address!), `${ch.slug} ${t.symbol}`);
  }
});

test("slugs and aliases are unique", () => {
  const seen = new Map<string, string>();
  for (const ch of allChains())
    for (const n of [ch.slug, ...ch.aliases]) {
      assert.ok(!seen.has(n) || seen.get(n) === ch.slug, `${n} used by ${seen.get(n)} and ${ch.slug}`);
      seen.set(n, ch.slug);
    }
});

test("resolves by slug, alias and chain id; suggests on a miss", () => {
  assert.equal(findChain("base-sepolia").chainId, 84532);
  assert.equal(findChain("Base Sepolia").slug, "base-sepolia");
  assert.equal(findChain("84532").slug, "base-sepolia");
  assert.equal(findChain("fuji").slug, "avalanche-fuji");
  assert.throws(() => findChain("base-sepoliaa"), /unknown chain/);
  assert.equal(findToken(findChain("base-sepolia"), "usdc").symbol, "USDC");
  assert.equal(findToken(findChain("base-sepolia"), undefined).symbol, "ETH");
});

test("every faucet drip points at a known chain and token", () => {
  for (const f of allFaucets())
    for (const d of f.drips) {
      const ch = findChain(d.chain);
      assert.equal(ch.slug, d.chain, `${f.id}: use the canonical slug ${ch.slug}, not ${d.chain}`);
      findToken(ch, d.token);
      assert.ok(ch.testnet, `${f.id} drips on mainnet ${d.chain}`);
    }
});

test("faucet ids are unique and URLs are https", () => {
  const ids = new Set<string>();
  for (const f of allFaucets()) {
    assert.ok(!ids.has(f.id), f.id);
    ids.add(f.id);
    for (const u of [f.url, ...Object.values(f.urlByChain ?? {})]) assert.match(u, /^https:\/\//, f.id);
  }
});

test("keys derive the addresses they claim", () => {
  const e = evm.generate();
  assert.equal(evm.addressOf(e.secret), e.address);
  const s = solana.generate();
  assert.equal(solana.addressOf(s.secret), s.address);
  assert.equal(b58decode(s.address).length, 32);
});

test("base58 round-trips, including leading zeros", () => {
  const b = Uint8Array.from([0, 0, 1, 2, 255]);
  assert.deepEqual(b58decode(b58encode(b)), b);
  assert.equal(b58encode(new Uint8Array(32)), "11111111111111111111111111111111"); // Solana system program
});

test("accepts single-dash long flags", () => {
  assert.deepEqual(normalizeArgv(["-new", "base-sepolia", "usdc", "-fund", "-view"]), ["new", "base-sepolia", "usdc", "--fund", "--view"]);
  assert.deepEqual(normalizeArgv(["--json", "fund", "x", "-n", "2"]), ["--json", "fund", "x", "-n", "2"]);
});
