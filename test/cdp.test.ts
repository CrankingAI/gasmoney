import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, verify, createPublicKey } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { cdpJwt, cdpClaim, cdpSupports, keyFrom, readCdpKeyFile, parseCdpKeyJson } from "../src/faucets/cdp.ts";
import { creditedFaucets, shouldStop, apiThrottledUntil } from "../src/commands/fund.ts";
import { findChain, findToken } from "../src/chains/registry.ts";

const decode = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString("utf8"));

function ed25519Secret() {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const jwk = privateKey.export({ format: "jwk" });
  const secret = Buffer.concat([Buffer.from(jwk.d!, "base64url"), Buffer.from(jwk.x!, "base64url")]).toString("base64");
  return { secret, publicKey };
}

test("CDP JWT (Ed25519): header, claims and a signature the public key verifies", () => {
  const { secret, publicKey } = ed25519Secret();
  const jwt = cdpJwt({ id: "key-123", secret }, "POST", "/platform/v2/evm/faucet", 1_700_000_000);
  const [h, p, s] = jwt.split(".") as [string, string, string];
  const header = decode(h);
  const claims = decode(p);
  assert.equal(header.alg, "EdDSA");
  assert.equal(header.kid, "key-123");
  assert.equal(header.typ, "JWT");
  assert.match(header.nonce, /^[0-9a-f]{32}$/);
  assert.deepEqual(claims, {
    sub: "key-123",
    iss: "cdp",
    uris: ["POST api.cdp.coinbase.com/platform/v2/evm/faucet"],
    iat: 1_700_000_000,
    nbf: 1_700_000_000,
    exp: 1_700_000_120,
  });
  assert.ok(verify(null, Buffer.from(`${h}.${p}`), publicKey, Buffer.from(s, "base64url")));
});

test("CDP JWT (legacy EC keys, PKCS#8 and SEC1 PEM): ES256 with a raw r||s signature", () => {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  for (const pem of [privateKey.export({ format: "pem", type: "pkcs8" }), privateKey.export({ format: "pem", type: "sec1" })] as string[]) {
    const jwt = cdpJwt({ id: "organizations/o/apiKeys/k", secret: pem }, "GET", "/platform/v2/evm/accounts");
    const [h, p, s] = jwt.split(".") as [string, string, string];
    assert.equal(decode(h).alg, "ES256");
    const sig = Buffer.from(s, "base64url");
    assert.equal(sig.length, 64);
    assert.ok(verify("sha256", Buffer.from(`${h}.${p}`), { key: createPublicKey(privateKey), dsaEncoding: "ieee-p1363" }, sig));
  }
});

test("bad CDP secrets are refused before anything is stored", () => {
  assert.throws(() => keyFrom("not-a-key"), /64 bytes/);
  assert.throws(() => keyFrom("-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----"), /PEM/);
});

test("CDP key file: current {id, privateKey} and legacy {name, privateKey}", () => {
  const dir = mkdtempSync(join(tmpdir(), "gm-cdp-"));
  writeFileSync(join(dir, "a.json"), JSON.stringify({ id: "abc", privateKey: "s1" }));
  writeFileSync(join(dir, "b.json"), JSON.stringify({ name: "organizations/x/apiKeys/y", privateKey: "s2" }));
  writeFileSync(join(dir, "c.json"), JSON.stringify({ hello: 1 }));
  assert.deepEqual(readCdpKeyFile(join(dir, "a.json")), { id: "abc", secret: "s1" });
  assert.deepEqual(readCdpKeyFile(join(dir, "b.json")), { id: "organizations/x/apiKeys/y", secret: "s2" });
  assert.throws(() => readCdpKeyFile(join(dir, "c.json")), /no id\/privateKey/);
});

test("cdpClaim: request shape, and how responses are classified", async () => {
  const { secret } = ed25519Secret();
  const creds = { id: "k", secret };
  const base = findChain("base-sepolia");
  const usdc = findToken(base, "usdc");
  const addr = "0x000000000000000000000000000000000000dEaD";
  const seen: { url: string; init: RequestInit }[] = [];
  const fake = (status: number, body: unknown) =>
    (async (url: string, init: RequestInit) => {
      seen.push({ url, init });
      return new Response(JSON.stringify(body), { status });
    }) as unknown as typeof fetch;

  assert.deepEqual(await cdpClaim(creds, base, usdc, addr, fake(200, { transactionHash: "0xabc" })), { ok: true, tx: "0xabc" });
  assert.equal(seen[0]!.url, "https://api.cdp.coinbase.com/platform/v2/evm/faucet");
  assert.deepEqual(JSON.parse(String(seen[0]!.init.body)), { network: "base-sepolia", address: addr, token: "usdc" });
  assert.match(String((seen[0]!.init.headers as Record<string, string>).Authorization), /^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);

  const capped = await cdpClaim(creds, base, usdc, addr, fake(429, { errorType: "faucet_limit_exceeded", errorMessage: "too many" }));
  assert.equal(capped.ok || capped.kind, "daily-cap");
  const burst = await cdpClaim(creds, base, usdc, addr, fake(429, { errorType: "rate_limit_exceeded", errorMessage: "slow down" }));
  assert.equal(burst.ok || burst.kind, "rate-limited");
  await assert.rejects(cdpClaim({ id: "k", secret: "garbage" }, base, usdc, addr, fake(200, {})), /64 bytes/); // bad key: usage error, nothing sent
  assert.equal(seen.length, 3); // 200, 429, 429: the bad-key call never reached fetch
  const auth = await cdpClaim(creds, base, usdc, addr, fake(401, { errorType: "unauthorized", errorMessage: "bad key" }));
  assert.equal(auth.ok || auth.kind, "auth");
  const down = await cdpClaim(creds, base, usdc, addr, (async () => { throw new Error("ECONNRESET"); }) as unknown as typeof fetch);
  assert.equal(down.ok || down.kind, "network");

  const sol = findChain("solana-devnet");
  await cdpClaim(creds, sol, sol.native, "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU", fake(200, { transactionSignature: "sig" }));
  assert.equal(seen.at(-1)!.url, "https://api.cdp.coinbase.com/platform/v2/solana/faucet");
  assert.deepEqual(JSON.parse(String(seen.at(-1)!.init.body)), { address: "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU", token: "sol" });
});

test("cdpSupports matches CDP's documented networks and tokens", () => {
  const base = findChain("base-sepolia");
  assert.ok(cdpSupports(base, findToken(base, "usdc")));
  assert.ok(cdpSupports(base, base.native));
  const fuji = findChain("avalanche-fuji");
  assert.ok(!cdpSupports(fuji, findToken(fuji, "usdc")));
  const hoodi = findChain("ethereum-hoodi");
  assert.ok(cdpSupports(hoodi, hoodi.native));
});

test("API flags fail fast with usage errors, before any network call", async () => {
  const run = promisify(execFile);
  const CLI = join(import.meta.dirname, "..", "src", "cli.ts");
  const env = { ...process.env, GASMONEY_HOME: mkdtempSync(join(tmpdir(), "gm-test-")) };
  const addr = "0x000000000000000000000000000000000000dEaD";
  for (const args of [
    ["fund", "base-sepolia", "usdc", "-w", addr, "--api-only", "--no-api"],
    ["fund", "avalanche-fuji", "usdc", "-w", addr, "--api-only"],
  ]) {
    await assert.rejects(run(process.execPath, [CLI, "--json", ...args], { env }), (e: { code: number; stdout: string }) => {
      assert.equal(e.code, 2, args.join(" "));
      assert.equal(typeof JSON.parse(e.stdout).title, "string");
      return true;
    });
  }
});

test("a pasted secret given where JSON was expected is never echoed back", () => {
  const { secret } = ed25519Secret();
  assert.throws(() => parseCdpKeyJson(secret, "stdin"), (e: Error & { hint?: string }) => {
    assert.ok(!e.message.includes(secret.slice(0, 6)) && !(e.hint ?? "").includes(secret.slice(0, 6)));
    return true;
  });
});

test("ledger credit: an API drip alone doesn't mark the browser faucets as claimed", () => {
  const one = 1_000_000n; // 1 USDC from the API
  assert.deepEqual(creditedFaucets(["circle"], one, one), []); // only the API paid
  assert.deepEqual(creditedFaucets(["circle"], 21n * one, one), ["circle"]); // Circle paid too
  assert.deepEqual(creditedFaucets(["circle"], 0n, 0n), ["circle"]); // nothing arrived: "tried", not claimed
});

test("watch stop rules with API claims and browser faucets mixed", () => {
  const one = 1_000_000n;
  const base = { interactive: true, quietMs: 0 };
  // API only: stop when the claimed amount has landed, or 30s after a partial/different amount
  assert.equal(shouldStop({ ...base, browsers: 0, delta: one, apiExpected: one }), true);
  assert.equal(shouldStop({ ...base, browsers: 0, delta: one, apiExpected: 3n * one }), false);
  assert.equal(shouldStop({ ...base, browsers: 0, delta: one, apiExpected: 3n * one, quietMs: 31_000 }), true);
  // API + one browser faucet: the API drip alone must not end the watch
  assert.equal(shouldStop({ ...base, browsers: 1, delta: one, apiExpected: one }), false);
  assert.equal(shouldStop({ ...base, browsers: 1, delta: 21n * one, apiExpected: one }), true);
  // several browser faucets: keep collecting until 2 quiet minutes
  assert.equal(shouldStop({ ...base, browsers: 2, delta: 21n * one, apiExpected: one }), false);
  assert.equal(shouldStop({ ...base, browsers: 2, delta: 21n * one, apiExpected: one, quietMs: 121_000 }), true);
  assert.equal(shouldStop({ ...base, interactive: false, browsers: 2, delta: 21n * one, apiExpected: one }), true);
});

test("API throttles are per chain+token+address, and `gm throttle cdp --clear` lifts them", () => {
  const a = "0x000000000000000000000000000000000000dEaD";
  const now = new Date("2026-12-01T12:00:00Z");
  const until = "2026-12-02T12:00:00Z";
  const ev = [{ t: "2026-12-01T11:00:00Z", type: "throttle" as const, faucet: "cdp-api:base-sepolia:USDC", address: a, until }];
  assert.equal(apiThrottledUntil("cdp-api:base-sepolia:USDC", a.toLowerCase(), ev, now)?.toISOString(), new Date(until).toISOString());
  assert.equal(apiThrottledUntil("cdp-api:base-sepolia:ETH", a, ev, now), undefined);
  assert.equal(apiThrottledUntil("cdp-api:base-sepolia:USDC", "0x0000000000000000000000000000000000000001", ev, now), undefined);
  const cleared = [...ev, { t: "2026-12-01T11:30:00Z", type: "clear" as const, faucet: "cdp" }];
  assert.equal(apiThrottledUntil("cdp-api:base-sepolia:USDC", a, cleared, now), undefined);
});
