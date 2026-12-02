import { createCipheriv, createDecipheriv, randomBytes, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import { keccak256 } from "viem";
import { scrypt as scryptJs } from "@noble/hashes/scrypt";

/**
 * Web3 Secret Storage (keystore V3): scrypt + aes-128-ctr + keccak MAC.
 * The same file format geth, MetaMask and Foundry (`cast wallet import --keystore`) read.
 * For non-EVM keys the plaintext is the UTF-8 export string, flagged in `x-gasmoney`.
 */
export interface KeystoreV3 {
  version: 3;
  id: string;
  address?: string;
  crypto: {
    cipher: "aes-128-ctr";
    cipherparams: { iv: string };
    ciphertext: string;
    kdf: "scrypt";
    kdfparams: { dklen: 32; n: number; r: number; p: number; salt: string };
    mac: string;
  };
  "x-gasmoney"?: { encoding: "hex" | "utf8" };
}

const N = 1 << 18; // geth "standard" strength
const R = 8;
const P = 1;

function derive(pass: string, salt: Buffer, n: number, r: number, p: number): Buffer {
  // Refuse parameters that would eat gigabytes; a hostile or corrupt file shouldn't hang the CLI.
  if (n > 1 << 20 || r > 16 || p > 16) throw new Error(`keystore scrypt params too large (n=${n}, r=${r}, p=${p})`);
  const pw = Buffer.from(pass, "utf8");
  // OpenSSL rejects N >= 2^(16r) (e.g. the spec's own r=1 vector); pure JS handles any valid params, just slower.
  if (n >= 2 ** (16 * r)) return Buffer.from(scryptJs(pw, salt, { N: n, r, p, dkLen: 32, maxmem: 2 ** 31 }));
  return scryptSync(pw, salt, 32, { N: n, r, p, maxmem: 128 * n * r * (p + 1) + 32 * 1024 * 1024 });
}

function mac(dk: Buffer, ciphertext: Buffer): Buffer {
  return Buffer.from(keccak256(Buffer.concat([dk.subarray(16, 32), ciphertext])).slice(2), "hex");
}

export function encrypt(secret: string, pass: string, evmAddress?: string): KeystoreV3 {
  const isHex = /^0x[0-9a-fA-F]{64}$/.test(secret);
  const plain = isHex ? Buffer.from(secret.slice(2), "hex") : Buffer.from(secret, "utf8");
  const salt = randomBytes(32);
  const iv = randomBytes(16);
  const dk = derive(pass, salt, N, R, P);
  const cipher = createCipheriv("aes-128-ctr", dk.subarray(0, 16), iv);
  const ciphertext = Buffer.concat([cipher.update(plain), cipher.final()]);
  return {
    version: 3,
    id: randomUUID(),
    ...(evmAddress ? { address: evmAddress.toLowerCase().replace(/^0x/, "") } : {}),
    crypto: {
      cipher: "aes-128-ctr",
      cipherparams: { iv: iv.toString("hex") },
      ciphertext: ciphertext.toString("hex"),
      kdf: "scrypt",
      kdfparams: { dklen: 32, n: N, r: R, p: P, salt: salt.toString("hex") },
      mac: mac(dk, ciphertext).toString("hex"),
    },
    ...(isHex ? {} : { "x-gasmoney": { encoding: "utf8" as const } }),
  };
}

export function decrypt(ks: KeystoreV3, pass: string): string {
  if (ks.version !== 3 || ks.crypto.kdf !== "scrypt" || ks.crypto.cipher !== "aes-128-ctr") {
    throw new Error("unsupported keystore format (need V3, scrypt, aes-128-ctr)");
  }
  const { n, r, p, salt } = ks.crypto.kdfparams;
  const dk = derive(pass, Buffer.from(salt, "hex"), n, r, p);
  const ct = Buffer.from(ks.crypto.ciphertext, "hex");
  const expected = Buffer.from(ks.crypto.mac, "hex");
  const actual = mac(dk, ct);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    throw new Error("keystore MAC mismatch: wrong passphrase or corrupted file");
  }
  const d = createDecipheriv("aes-128-ctr", dk.subarray(0, 16), Buffer.from(ks.crypto.cipherparams.iv, "hex"));
  const plain = Buffer.concat([d.update(ct), d.final()]);
  return ks["x-gasmoney"]?.encoding === "utf8" ? plain.toString("utf8") : "0x" + plain.toString("hex");
}
