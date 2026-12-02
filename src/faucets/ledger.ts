import { appendFileSync, readFileSync, existsSync } from "node:fs";
import { paths, ensureHome } from "../core/paths.ts";
import type { Faucet } from "./types.ts";

/**
 * The ledger is gasmoney's memory: an append-only JSONL file at ~/.gasmoney/ledger.jsonl.
 * Append-only means concurrent `gm` runs can't corrupt each other, and it is greppable.
 * Throttle state is derived from it on read; nothing is ever rewritten.
 */
export type LedgerOutcome = "funded" | "timeout" | "cancelled" | "unwatched";

export type LedgerEvent =
  | { t: string; type: "session"; session: string; chain: string; token: string; address: string; faucets: string[]; before: string; after: string; outcome: LedgerOutcome; transfers?: { from: string; value: string; tx: string }[]; api?: { faucet: string; ok: number; failed: number; tx: string[] } }
  | { t: string; type: "throttle"; faucet: string; address?: string; until: string; note?: string }
  | { t: string; type: "clear"; faucet: string; address?: string };

export function append(ev: LedgerEvent): void {
  ensureHome();
  appendFileSync(paths.ledger, JSON.stringify(ev) + "\n", { mode: 0o600 });
}

export function readLedger(): LedgerEvent[] {
  if (!existsSync(paths.ledger)) return [];
  return readFileSync(paths.ledger, "utf8")
    .split("\n")
    .filter(Boolean)
    .flatMap((l) => {
      try {
        return [JSON.parse(l) as LedgerEvent];
      } catch {
        return []; // a torn last line from a crash shouldn't brick the tool
      }
    });
}

export interface ThrottleStatus {
  state: "ready" | "throttled" | "likely-claimed";
  until?: Date;
  why?: string;
  lastTried?: Date;
}

/**
 * Is `faucet` usable for `address` right now?
 *  - throttled:      someone recorded a throttle (gm throttle ...) that hasn't expired
 *  - likely-claimed: a funded session opened this faucet within its cooldown window
 *  - ready:          otherwise
 * The cooldown scope matters: per-account and per-IP limits follow you to a new wallet.
 */
export function throttleStatus(f: Faucet, address: string, events = readLedger(), now = new Date()): ThrottleStatus {
  const appliesTo = (a?: string) => !a || f.cooldown?.scope !== "address" || a.toLowerCase() === address.toLowerCase();
  let lastClear = 0;
  let explicit: { until: Date; note?: string } | undefined;
  let claimed: Date | undefined;
  let lastTried: Date | undefined;
  let soleFaucet = false;

  for (const ev of events) {
    const t = new Date(ev.t);
    if (ev.type === "clear" && ev.faucet === f.id && appliesTo(ev.address)) {
      lastClear = t.getTime();
      explicit = undefined;
      claimed = undefined;
    } else if (ev.type === "throttle" && ev.faucet === f.id && appliesTo(ev.address)) {
      explicit = { until: new Date(ev.until), note: ev.note };
    } else if (ev.type === "session" && ev.faucets.includes(f.id) && t.getTime() > lastClear) {
      const mine = ev.address.toLowerCase() === address.toLowerCase();
      if (mine) lastTried = t;
      if (ev.outcome === "funded" && (mine || f.cooldown?.scope !== "address")) {
        claimed = t;
        soleFaucet = ev.faucets.length === 1;
      }
    }
  }

  if (explicit && explicit.until > now) {
    return { state: "throttled", until: explicit.until, why: explicit.note ?? "recorded throttle", lastTried };
  }
  if (claimed && f.cooldown) {
    const until = new Date(claimed.getTime() + f.cooldown.hours * 3600_000);
    if (until > now) {
      return {
        state: soleFaucet ? "throttled" : "likely-claimed",
        until,
        why: `funded ${soleFaucet ? "" : "(maybe) "}from here; ${f.cooldown.hours}h per ${f.cooldown.scope}`,
        lastTried,
      };
    }
  }
  return { state: "ready", lastTried };
}

/** Parse "24h", "90m", "2d", "1h30m" into milliseconds. */
export function parseDuration(s: string): number {
  const re = /(\d+(?:\.\d+)?)\s*(d|h|m|s)/gi;
  let ms = 0;
  let matched = "";
  for (const m of s.matchAll(re)) {
    matched += m[0];
    ms += Number(m[1]) * { d: 86400_000, h: 3600_000, m: 60_000, s: 1000 }[m[2]!.toLowerCase() as "d" | "h" | "m" | "s"];
  }
  if (!ms || matched.replace(/\s/g, "") !== s.replace(/\s/g, "")) throw new Error(`bad duration '${s}' (try 24h, 90m, 2d)`);
  return ms;
}
