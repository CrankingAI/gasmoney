/**
 * Probe every faucet page in the catalog and record whether it still answers.
 *
 *   node scripts/check-faucets.ts            print a table, write data/faucet-health.json if any status changed
 *   node scripts/check-faucets.ts --json     print the results as JSON instead (writes nothing)
 *   node scripts/check-faucets.ts --write    always write the file
 *
 * Exit 0 when nothing changed, 10 when data/faucet-health.json was (re)written: the scheduled
 * workflow opens a PR only then. Status is coarse on purpose: many faucets sit behind bot
 * protection, so a 403 means "can't tell", not "down".
 *
 *   ok       2xx/3xx
 *   blocked  401/403/429 or another 4xx, or a bot-challenge 503: reachable, but not to a script
 *   gone     404/410, or the domain no longer resolves
 *   down     5xx, timeout, connection refused, TLS failure
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { CATALOG } from "../src/faucets/catalog.ts";
import type { Faucet } from "../src/faucets/types.ts";

export type Status = "ok" | "blocked" | "gone" | "down";
export interface Probe {
  url: string;
  status: Status;
  http?: number;
  error?: string;
  ms?: number;
}
export interface FaucetHealth extends Probe {
  /** Per-chain pages (urlByChain) that did not answer ok. */
  pages?: Record<string, Probe>;
}
export interface HealthFile {
  checked: string;
  results: Record<string, FaucetHealth>;
}

const OUT = join(import.meta.dirname, "..", "data", "faucet-health.json");
const UA = "gasmoney-faucet-check/1 (+https://github.com/CrankingAI/gasmoney)";
const TIMEOUT_MS = 20_000;
const CONCURRENCY = 6;

/** Fill a faucet URL template with harmless placeholder values. */
export function concreteUrl(url: string, chain?: string): string {
  return url
    .replaceAll("{address}", "0x000000000000000000000000000000000000dEaD")
    .replaceAll("{chainId}", "84532")
    .replaceAll("{chain}", chain ?? "base-sepolia")
    .replaceAll("{token}", "eth");
}

export function classify(http: number, headers: Headers): Status {
  if (http < 400) return "ok";
  if (http === 404 || http === 410) return "gone";
  if (http === 503 && (headers.get("cf-mitigated") || /cloudflare|vercel|akamai/i.test(headers.get("server") ?? ""))) return "blocked";
  if (http < 500) return "blocked";
  return "down";
}

export function classifyError(e: unknown): { status: Status; error: string } {
  const err = e as Error & { cause?: { code?: string; message?: string } };
  const code = err.cause?.code ?? (err.name === "TimeoutError" ? "TIMEOUT" : undefined);
  const error = code ?? err.cause?.message ?? err.message;
  return { status: code === "ENOTFOUND" ? "gone" : "down", error };
}

export async function probe(url: string, fetchImpl: typeof fetch = fetch): Promise<Probe> {
  const t0 = Date.now();
  try {
    const res = await fetchImpl(url, {
      redirect: "follow",
      headers: { "User-Agent": UA, Accept: "text/html,*/*" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    await res.body?.cancel();
    return { url, status: classify(res.status, res.headers), http: res.status, ms: Date.now() - t0 };
  } catch (e) {
    return { url, ...classifyError(e), ms: Date.now() - t0 };
  }
}

async function pool<T, R>(items: T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) {
        const k = i++;
        out[k] = await fn(items[k]!);
      }
    }),
  );
  return out;
}

export async function checkAll(faucets: Faucet[] = CATALOG, fetchImpl: typeof fetch = fetch): Promise<HealthFile> {
  // Probe each distinct URL once, even when several faucets or chains share it.
  const jobs = new Map<string, string>(); // concrete url -> concrete url
  for (const f of faucets) {
    jobs.set(concreteUrl(f.url), concreteUrl(f.url));
    for (const [chain, u] of Object.entries(f.urlByChain ?? {})) jobs.set(concreteUrl(u, chain), concreteUrl(u, chain));
  }
  const urls = [...jobs.keys()];
  const probes = await pool(urls, CONCURRENCY, (u) => probe(u, fetchImpl));
  const byUrl = new Map(urls.map((u, k) => [u, probes[k]!]));

  const results: Record<string, FaucetHealth> = {};
  for (const f of faucets) {
    const main = byUrl.get(concreteUrl(f.url))!;
    const pages: Record<string, Probe> = {};
    for (const [chain, u] of Object.entries(f.urlByChain ?? {})) {
      const p = byUrl.get(concreteUrl(u, chain))!;
      if (p.status !== "ok") pages[chain] = p;
    }
    results[f.id] = { ...main, ...(Object.keys(pages).length ? { pages } : {}) };
  }
  return { checked: new Date().toISOString(), results };
}

/** The part of a result that matters for "did anything change": statuses, not timings. */
export function fingerprint(h: HealthFile | undefined): string {
  if (!h) return "";
  const rows = Object.entries(h.results)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, r]) => [id, r.status, ...Object.entries(r.pages ?? {}).sort().map(([c, p]) => `${c}:${p.status}`)].join(","));
  return rows.join("\n");
}

function readPrevious(): HealthFile | undefined {
  try {
    return JSON.parse(readFileSync(OUT, "utf8")) as HealthFile;
  } catch {
    return undefined;
  }
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const health = await checkAll();
  if (args.has("--json")) {
    process.stdout.write(JSON.stringify(health, null, 2) + "\n");
    return;
  }
  const mark: Record<Status, string> = { ok: "✔", blocked: "?", gone: "✘", down: "✘" };
  for (const [id, r] of Object.entries(health.results)) {
    const extra = r.pages ? `  (${Object.entries(r.pages).map(([c, p]) => `${c}: ${p.status}`).join(", ")})` : "";
    console.log(`${mark[r.status]} ${id.padEnd(22)} ${r.status.padEnd(8)} ${String(r.http ?? r.error ?? "").padEnd(12)} ${r.url}${extra}`);
  }
  const changed = fingerprint(readPrevious()) !== fingerprint(health);
  if (changed || args.has("--write")) {
    mkdirSync(dirname(OUT), { recursive: true });
    writeFileSync(OUT, JSON.stringify(health, null, 2) + "\n");
    console.log(`\nwrote ${OUT}${changed ? " (statuses changed)" : ""}`);
    process.exitCode = 10;
  } else {
    console.log("\nno status changes");
  }
}

if (import.meta.main) await main();
