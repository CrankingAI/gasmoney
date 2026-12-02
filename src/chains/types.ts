export type FamilyId = "evm" | "solana";

export interface Token {
  /** Upper-case ticker as users type it: ETH, USDC, SOL. */
  symbol: string;
  decimals: number;
  /** Contract address / mint. Absent for the chain's native gas token. */
  address?: string;
  /** Who issues the testnet token, when it matters (Circle for USDC). */
  issuer?: string;
}

export interface Chain {
  slug: string;
  name: string;
  family: FamilyId;
  chainId?: number;
  /** Default public RPC; overridable via GM_RPC_<SLUG> or config.rpc. */
  rpc: string;
  explorer?: string;
  testnet: boolean;
  native: Token;
  /** Non-native tokens we know the address of. */
  tokens: Token[];
  aliases: string[];
  /** true when gasmoney has hand-checked data for it (tokens, faucets); false when it came from viem's list as-is. */
  curated: boolean;
  /** Superseded or shut down; still resolvable, but flagged. */
  deprecated?: string;
}

export interface GeneratedKey {
  address: string;
  /** The private key in the format other tools import (0x-hex for EVM, base58 for Solana). */
  secret: string;
}

export interface Family {
  id: FamilyId;
  generate(): GeneratedKey;
  /** Recompute the address from an exported secret, to prove a stored key is intact. */
  addressOf(secret: string): string;
  isAddress(s: string): boolean;
  normalizeAddress(s: string): string;
  /** Raw (integer) balance of a token; native when token.address is absent. */
  balance(chain: Chain, token: Token, address: string, rpc: string): Promise<bigint>;
  /** A real, cheap read used by `doctor` to prove the RPC answers. */
  head(chain: Chain, rpc: string): Promise<bigint>;
}

export function formatUnits(raw: bigint, decimals: number, maxFraction = 6): string {
  const neg = raw < 0n;
  const v = neg ? -raw : raw;
  const base = 10n ** BigInt(decimals);
  const whole = v / base;
  let frac = (v % base).toString().padStart(decimals, "0").slice(0, maxFraction).replace(/0+$/, "");
  if (!frac && v % base !== 0n) frac = "0".repeat(maxFraction - 1) + "1"; // dust: don't print 0
  return `${neg ? "-" : ""}${whole}${frac ? "." + frac : ""}`;
}
