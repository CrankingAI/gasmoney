import * as viemChains from "viem/chains";
import { CURATED } from "./curated.ts";
import { evm } from "./evm.ts";
import { solana } from "./solana.ts";
import type { Chain, Family, FamilyId, Token } from "./types.ts";
import { usageError } from "../core/errors.ts";

export const FAMILIES: Record<FamilyId, Family> = { evm, solana };

interface ViemChainLike {
  id: number;
  name: string;
  testnet?: boolean;
  nativeCurrency: { symbol: string; decimals: number };
  rpcUrls: { default: { http: readonly string[] } };
  blockExplorers?: { default: { url: string } };
}

const kebab = (s: string) =>
  s
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1-$2")
    .toLowerCase();

const viemMap = viemChains as unknown as Record<string, ViemChainLike | undefined>;

function fromViem(key: string, v: ViemChainLike): Chain {
  return {
    slug: kebab(key),
    name: v.name,
    family: "evm",
    chainId: v.id,
    rpc: v.rpcUrls.default.http[0] ?? "",
    explorer: v.blockExplorers?.default.url,
    testnet: v.testnet === true,
    native: { symbol: v.nativeCurrency.symbol.toUpperCase(), decimals: v.nativeCurrency.decimals },
    tokens: [],
    aliases: [],
    curated: false,
  };
}

function build(): Chain[] {
  const out: Chain[] = [];
  const seenIds = new Set<number>();
  const seenSlugs = new Set<string>();

  for (const cc of CURATED) {
    const v = cc.viem ? viemMap[cc.viem] : undefined;
    if (cc.viem && !v) continue; // viem dropped it; skip rather than ship a half-defined chain
    const base: Chain = v
      ? fromViem(cc.viem!, v)
      : {
          slug: cc.slug,
          name: cc.name ?? cc.slug,
          family: cc.family ?? "evm",
          rpc: "",
          testnet: cc.testnet ?? true,
          native: cc.native ?? { symbol: "ETH", decimals: 18 },
          tokens: [],
          aliases: [],
          curated: true,
        };
    const chain: Chain = {
      ...base,
      slug: cc.slug,
      name: cc.name ?? base.name,
      family: cc.family ?? base.family,
      chainId: cc.chainId ?? base.chainId,
      rpc: cc.rpc ?? base.rpc,
      explorer: cc.explorer ?? base.explorer,
      testnet: cc.testnet ?? base.testnet,
      native: cc.native ?? base.native,
      tokens: cc.tokens ?? [],
      aliases: [...(cc.aliases ?? []), ...(cc.viem && kebab(cc.viem) !== cc.slug ? [kebab(cc.viem)] : [])],
      curated: true,
      deprecated: cc.deprecated,
    };
    out.push(chain);
    if (chain.chainId) seenIds.add(chain.chainId);
    seenSlugs.add(chain.slug);
  }

  // Every other EVM testnet viem knows: balances and wallets work; no curated tokens or faucets.
  for (const [key, v] of Object.entries(viemMap)) {
    if (!v || typeof v !== "object" || typeof v.id !== "number" || v.testnet !== true) continue;
    if (seenIds.has(v.id) || /preconf/i.test(key)) continue;
    const ch = fromViem(key, v);
    if (!ch.rpc || seenSlugs.has(ch.slug)) continue;
    seenIds.add(v.id);
    seenSlugs.add(ch.slug);
    out.push(ch);
  }
  return out;
}

let cache: Chain[] | undefined;
export function allChains(): Chain[] {
  return (cache ??= build());
}

function distance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0]![j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length]![b.length]!;
}

/** Resolve a chain by slug, alias, or numeric chain id. Suggests the nearest slugs on a miss. */
export function findChain(input: string): Chain {
  const q = input.trim().toLowerCase().replace(/[\s_]+/g, "-");
  const chains = allChains();
  const hit =
    chains.find((c) => c.slug === q) ??
    chains.find((c) => c.aliases.includes(q)) ??
    (/^\d+$/.test(q) ? chains.find((c) => c.chainId === Number(q)) : undefined);
  if (hit) return hit;
  const near = chains
    .flatMap((c) => [c.slug, ...c.aliases].map((n) => ({ n, slug: c.slug, curated: c.curated, d: distance(q, n) })))
    .sort((a, b) => a.d - b.d || Number(b.curated) - Number(a.curated))
    .filter((x, i, arr) => arr.findIndex((y) => y.slug === x.slug) === i)
    .slice(0, 3)
    .map((x) => x.slug);
  throw usageError(`unknown chain '${input}'`, `did you mean: ${near.join(", ")}?  (\`gm chains --all\` lists every chain)`);
}

export function findToken(chain: Chain, symbol: string | undefined): Token {
  if (!symbol) return chain.native;
  const s = symbol.toUpperCase();
  if (s === chain.native.symbol || s === "NATIVE" || s === "GAS") return chain.native;
  const t = chain.tokens.find((x) => x.symbol === s);
  if (t) return t;
  const known = [chain.native.symbol, ...chain.tokens.map((x) => x.symbol)].join(", ");
  throw usageError(`gasmoney doesn't know ${s} on ${chain.slug}`, `known tokens there: ${known}`);
}

export const familyOf = (chain: Chain): Family => FAMILIES[chain.family];
