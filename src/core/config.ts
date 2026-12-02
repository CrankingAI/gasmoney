import { readFileSync, writeFileSync, renameSync } from "node:fs";
import { paths, ensureHome, type Resolved } from "./paths.ts";
import { envError } from "./errors.ts";

export type StoreKind = "keystore" | "plain";

export interface Config {
  /** Default wallet name per chain family, e.g. { evm: "dev", solana: "sol-1" }. */
  defaultWallet?: Record<string, string>;
  /** RPC overrides by chain slug. */
  rpc?: Record<string, string>;
  /** How new wallets store keys when --store/--plain is not given. */
  store?: StoreKind;
  /** How many faucet pages `fund` opens at once. */
  maxFaucets?: number;
  /** Browser app to open faucets in (macOS `open -a`), e.g. "Google Chrome". */
  browser?: string;
}

export function loadConfig(): Config {
  try {
    return JSON.parse(readFileSync(paths.config, "utf8")) as Config;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw envError(`config file ${paths.config} is not valid JSON`, "fix or delete it");
  }
}

export function saveConfig(cfg: Config): void {
  ensureHome();
  const tmp = `${paths.config}.tmp`;
  writeFileSync(tmp, JSON.stringify(cfg, null, 2) + "\n", { mode: 0o600 });
  renameSync(tmp, paths.config);
}

const envKey = (slug: string) => `GM_RPC_${slug.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;

/** RPC for a chain: env GM_RPC_<SLUG> > config.rpc[slug] > registry default. */
export function resolveRpc(slug: string, fallback: string, cfg = loadConfig()): Resolved<string> & { envKey: string } {
  const key = envKey(slug);
  const env = process.env[key];
  if (env) return { value: env, source: "env", envKey: key };
  const c = cfg.rpc?.[slug];
  if (c) return { value: c, source: "config", envKey: key };
  return { value: fallback, source: "default", envKey: key };
}

export function resolveStore(flag: StoreKind | undefined, cfg = loadConfig()): Resolved<StoreKind> {
  if (flag) return { value: flag, source: "flag" };
  const env = process.env.GM_STORE;
  if (env === "plain" || env === "keystore") return { value: env, source: "env" };
  if (cfg.store) return { value: cfg.store, source: "config" };
  return { value: "keystore", source: "default" };
}

export function resolveMaxFaucets(flag: number | undefined, cfg = loadConfig()): Resolved<number> {
  if (flag !== undefined) return { value: flag, source: "flag" };
  const env = Number(process.env.GM_MAX_FAUCETS);
  if (Number.isInteger(env) && env > 0) return { value: env, source: "env" };
  if (cfg.maxFaucets) return { value: cfg.maxFaucets, source: "config" };
  return { value: 3, source: "default" };
}

export function resolveBrowser(flag: string | undefined, cfg = loadConfig()): Resolved<string | undefined> {
  if (flag) return { value: flag, source: "flag" };
  if (process.env.GM_BROWSER) return { value: process.env.GM_BROWSER, source: "env" };
  if (cfg.browser) return { value: cfg.browser, source: "config" };
  return { value: undefined, source: "default" };
}
