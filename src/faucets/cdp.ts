import { createPrivateKey, randomBytes, sign, type KeyObject } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Chain, Token } from "../chains/types.ts";
import { envError, usageError } from "../core/errors.ts";
import { keychainItems } from "../wallet/keychain.ts";

/**
 * Coinbase Developer Platform (CDP) faucet API: the browser-free way to claim from the CDP faucet.
 *
 *   POST https://api.cdp.coinbase.com/platform/v2/evm/faucet     {network, address, token} → {transactionHash}
 *   POST https://api.cdp.coinbase.com/platform/v2/solana/faucet  {address, token}          → {transactionSignature}
 *
 * Auth is a 2-minute Bearer JWT signed with the CDP API key (Ed25519, or ECDSA P-256 for older keys),
 * built here with node:crypto the same way @coinbase/cdp-sdk's generateJwt does. No wallet secret
 * is needed: faucet requests don't sign anything with a CDP-held wallet.
 */
export const CDP_HOST = "api.cdp.coinbase.com";

/** Where the API can drip, keyed by gasmoney chain slug. Tokens are the API's lower-case names. */
const NETWORKS: Record<string, { path: string; network?: string; tokens: string[] }> = {
  "base-sepolia": { path: "/platform/v2/evm/faucet", network: "base-sepolia", tokens: ["eth", "usdc", "eurc", "cbbtc"] },
  "ethereum-sepolia": { path: "/platform/v2/evm/faucet", network: "ethereum-sepolia", tokens: ["eth", "usdc", "eurc", "cbbtc"] },
  "ethereum-hoodi": { path: "/platform/v2/evm/faucet", network: "ethereum-hoodi", tokens: ["eth"] },
  "solana-devnet": { path: "/platform/v2/solana/faucet", tokens: ["sol", "usdc"] },
};

export function cdpSupports(chain: Chain, token: Token): boolean {
  return !!NETWORKS[chain.slug]?.tokens.includes(token.symbol.toLowerCase());
}

export interface CdpCredentials {
  id: string;
  secret: string;
  source: "env" | "keychain";
}

const KEYCHAIN_ACCOUNT = "apikey:cdp";

/** Env (CDP_API_KEY_ID + CDP_API_KEY_SECRET) wins over the Keychain, so CI and one-off overrides work. */
export function cdpCredentials(): CdpCredentials | undefined {
  const id = process.env.CDP_API_KEY_ID;
  const secret = process.env.CDP_API_KEY_SECRET;
  if (id && secret) return { id, secret: secret.replaceAll("\\n", "\n"), source: "env" };
  const stored = keychainItems.get(KEYCHAIN_ACCOUNT);
  if (!stored) return undefined;
  try {
    const v = JSON.parse(stored) as { id: string; secret: string };
    return { id: v.id, secret: v.secret, source: "keychain" };
  } catch {
    return undefined;
  }
}

export function saveCdpCredentials(id: string, secret: string): void {
  if (!keychainItems.available()) {
    throw envError("no Keychain on this platform to store the key", "set CDP_API_KEY_ID and CDP_API_KEY_SECRET in the environment instead");
  }
  keyFrom(secret); // refuse to store something that can't sign
  keychainItems.set(KEYCHAIN_ACCOUNT, JSON.stringify({ id, secret }));
}

export const removeCdpCredentials = () => keychainItems.remove(KEYCHAIN_ACCOUNT);

/**
 * Read the JSON the CDP Portal downloads when you create a key. Current keys: {"id", "privateKey"};
 * legacy keys: {"name": "organizations/…/apiKeys/…", "privateKey": "-----BEGIN EC PRIVATE KEY-----…"}.
 */
export function readCdpKeyFile(path: string): { id: string; secret: string } {
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch (e) {
    throw usageError(`could not read ${path}: ${(e as NodeJS.ErrnoException).code ?? "error"}`);
  }
  return parseCdpKeyJson(raw, path);
}

/** Parse key JSON. Errors never quote the input: it may be a pasted secret rather than JSON. */
export function parseCdpKeyJson(raw: string, where: string): { id: string; secret: string } {
  let v: Record<string, unknown>;
  try {
    v = JSON.parse(raw);
  } catch {
    throw usageError(`${where} is not JSON`, "give the cdp_api_key.json file the CDP Portal downloaded, not the bare secret");
  }
  const id = (v.id ?? v.name ?? v.apiKeyId) as string | undefined;
  const secret = (v.privateKey ?? v.secret ?? v.apiKeySecret) as string | undefined;
  if (typeof id !== "string" || typeof secret !== "string") {
    throw usageError(`${where} has no id/privateKey`, "use the JSON file the CDP Portal downloaded when you created the key");
  }
  return { id, secret };
}

/** Parse a CDP key secret: base64 of 64 bytes (Ed25519 seed‖public key) or a PEM EC private key. */
export function keyFrom(secret: string): { key: KeyObject; alg: "EdDSA" | "ES256" } {
  const s = secret.trim();
  if (s.includes("-----BEGIN")) {
    try {
      const key = createPrivateKey(s);
      if (key.asymmetricKeyType !== "ec") throw new Error(`a ${key.asymmetricKeyType} key`);
      return { key, alg: "ES256" };
    } catch (e) {
      throw usageError(`CDP key secret is a PEM but not a usable EC key: ${(e as Error).message}`);
    }
  }
  const raw = Buffer.from(s, "base64");
  if (raw.length !== 64) throw usageError("CDP key secret should be base64 of 64 bytes (Ed25519) or a PEM EC key", "copy the privateKey value from the downloaded key file");
  const key = createPrivateKey({
    key: { kty: "OKP", crv: "Ed25519", d: raw.subarray(0, 32).toString("base64url"), x: raw.subarray(32).toString("base64url") },
    format: "jwk",
  });
  return { key, alg: "EdDSA" };
}

const b64u = (v: unknown) => Buffer.from(typeof v === "string" ? v : JSON.stringify(v)).toString("base64url");

/** The Bearer JWT CDP expects: kid/nonce header; sub/iss/uris/nbf/exp claims; valid 120s. */
export function cdpJwt(creds: { id: string; secret: string }, method: string, path: string, nowSec = Math.floor(Date.now() / 1000)): string {
  const { key, alg } = keyFrom(creds.secret);
  const header = { alg, kid: creds.id, typ: "JWT", nonce: randomBytes(16).toString("hex") };
  const claims = { sub: creds.id, iss: "cdp", uris: [`${method} ${CDP_HOST}${path}`], iat: nowSec, nbf: nowSec, exp: nowSec + 120 };
  const input = `${b64u(header)}.${b64u(claims)}`;
  const sig = alg === "EdDSA" ? sign(null, Buffer.from(input), key) : sign("sha256", Buffer.from(input), { key, dsaEncoding: "ieee-p1363" });
  return `${input}.${sig.toString("base64url")}`;
}

export type CdpClaim =
  | { ok: true; tx: string }
  | { ok: false; status: number; kind: "daily-cap" | "rate-limited" | "auth" | "rejected" | "server" | "network"; message: string };

/**
 * One faucet request. Never throws for HTTP/network failures; the caller decides what they mean.
 * Throws (usage error) only when the key itself can't sign, before anything is sent.
 */
export async function cdpClaim(creds: { id: string; secret: string }, chain: Chain, token: Token, address: string, fetchImpl: typeof fetch = fetch): Promise<CdpClaim> {
  const net = NETWORKS[chain.slug];
  if (!net) return { ok: false, status: 0, kind: "rejected", message: `CDP has no faucet on ${chain.slug}` };
  const body = { ...(net.network ? { network: net.network } : {}), address, token: token.symbol.toLowerCase() };
  const authorization = `Bearer ${cdpJwt(creds, "POST", net.path)}`; // a bad key is a usage error, not a network one
  let res: Response;
  let text: string;
  try {
    res = await fetchImpl(`https://${CDP_HOST}${net.path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: authorization },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
    text = await res.text();
  } catch (e) {
    return { ok: false, status: 0, kind: "network", message: `${(e as Error).message} (a claim may still land)` };
  }
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(text);
  } catch {
    /* non-JSON error page */
  }
  if (res.ok) {
    const tx = (json.transactionHash ?? json.transactionSignature) as string | undefined;
    return tx ? { ok: true, tx } : { ok: false, status: res.status, kind: "server", message: "CDP answered 200 without a transaction" };
  }
  const message = String(json.errorMessage ?? json.message ?? (text.slice(0, 200) || res.statusText));
  const type = String(json.errorType ?? "");
  const kind =
    type === "faucet_limit_exceeded" ? "daily-cap"
    : res.status === 429 ? "rate-limited"
    : res.status === 401 || res.status === 403 || type === "unauthorized" || type === "forbidden" ? "auth"
    : res.status >= 500 ? "server"
    : "rejected";
  return { ok: false, status: res.status, kind, message: type ? `${type}: ${message}` : message };
}
