import { homedir } from "node:os";
import { join } from "node:path";
import { mkdirSync } from "node:fs";

export interface Resolved<T> {
  value: T;
  source: "env" | "config" | "default" | "flag";
}

/** Where gasmoney keeps wallets, config and the faucet ledger. */
export function home(): Resolved<string> {
  const env = process.env.GASMONEY_HOME;
  if (env) return { value: env, source: "env" };
  return { value: join(homedir(), ".gasmoney"), source: "default" };
}

export const paths = {
  get root() {
    return home().value;
  },
  get wallets() {
    return join(home().value, "wallets");
  },
  get config() {
    return join(home().value, "config.json");
  },
  get ledger() {
    return join(home().value, "ledger.jsonl");
  },
};

/** Create the home and wallets directories, owner-only. */
export function ensureHome(): void {
  mkdirSync(paths.root, { recursive: true, mode: 0o700 });
  mkdirSync(paths.wallets, { recursive: true, mode: 0o700 });
}
