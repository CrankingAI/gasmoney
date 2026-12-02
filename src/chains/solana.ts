import { createPrivateKey, createPublicKey, generateKeyPairSync } from "node:crypto";
import { b58decode, b58encode } from "./base58.ts";
import type { Family } from "./types.ts";

// PKCS#8 DER prefix for a raw 32-byte Ed25519 seed.
const PKCS8_ED25519_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");

function pubFromSeed(seed: Uint8Array): Uint8Array {
  const priv = createPrivateKey({ key: Buffer.concat([PKCS8_ED25519_PREFIX, seed]), format: "der", type: "pkcs8" });
  const spki = createPublicKey(priv).export({ format: "der", type: "spki" });
  return new Uint8Array(spki.subarray(spki.length - 32));
}

async function rpcCall<T>(rpc: string, method: string, params: unknown[]): Promise<T> {
  const res = await fetch(rpc, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`${method}: HTTP ${res.status} ${await res.text()}`);
  const body = (await res.json()) as { result?: T; error?: { code: number; message: string } };
  if (body.error) throw new Error(`${method}: ${body.error.code} ${body.error.message}`);
  return body.result as T;
}

export const solana: Family = {
  id: "solana",
  generate() {
    const { privateKey } = generateKeyPairSync("ed25519");
    const der = privateKey.export({ format: "der", type: "pkcs8" });
    const seed = new Uint8Array(der.subarray(der.length - 32));
    const pub = pubFromSeed(seed);
    // Secret is the 64-byte seed||pubkey keypair in base58: what Phantom/Solflare import.
    return { address: b58encode(pub), secret: b58encode(Uint8Array.from([...seed, ...pub])) };
  },
  addressOf(secret) {
    const kp = b58decode(secret);
    if (kp.length !== 64) throw new Error(`Solana keypair must be 64 bytes, got ${kp.length}`);
    return b58encode(pubFromSeed(kp.subarray(0, 32)));
  },
  isAddress(s) {
    try {
      return b58decode(s).length === 32;
    } catch {
      return false;
    }
  },
  normalizeAddress: (s) => s,
  async balance(_chain, token, address, rpc) {
    if (!token.address) {
      const r = await rpcCall<{ value: number }>(rpc, "getBalance", [address, { commitment: "confirmed" }]);
      return BigInt(r.value);
    }
    const r = await rpcCall<{ value: { account: { data: { parsed: { info: { tokenAmount: { amount: string } } } } } }[] }>(
      rpc,
      "getTokenAccountsByOwner",
      [address, { mint: token.address }, { encoding: "jsonParsed", commitment: "confirmed" }],
    );
    return r.value.reduce((sum, a) => sum + BigInt(a.account.data.parsed.info.tokenAmount.amount), 0n);
  },
  async head(_chain, rpc) {
    return BigInt(await rpcCall<number>(rpc, "getSlot", [{ commitment: "confirmed" }]));
  },
};
