import { CATALOG } from "./catalog.ts";
import { throttleStatus, readLedger, type ThrottleStatus } from "./ledger.ts";
import type { Chain, Token } from "../chains/types.ts";
import type { Faucet } from "./types.ts";
import { usageError } from "../core/errors.ts";

export const allFaucets = (): Faucet[] => CATALOG;

export function getFaucet(id: string): Faucet {
  const f = CATALOG.find((x) => x.id === id);
  if (!f) throw usageError(`unknown faucet '${id}'`, "`gm faucets` lists them");
  return f;
}

/** Drips on `chain` (optionally of `token`). A drip token of "NATIVE" means the chain's gas token. */
export const dripsFor = (f: Faucet, chain: Chain, token?: Token) =>
  f.drips.filter((d) => d.chain === chain.slug && (!token || d.token === token.symbol || (d.token === "NATIVE" && !token.address)));

export const dripSymbol = (d: { token: string }, chain: Chain) => (d.token === "NATIVE" ? chain.native.symbol : d.token);

export interface Candidate {
  faucet: Faucet;
  amount?: string;
  status: ThrottleStatus;
}

/** Faucets that drip `token` on `chain`, easiest first, with throttle status for `address`. */
export function candidates(chain: Chain, token: Token, address: string): Candidate[] {
  const events = readLedger();
  return CATALOG.flatMap((f) => {
    const d = dripsFor(f, chain, token)[0];
    return d ? [{ faucet: f, amount: d.amount, status: throttleStatus(f, address, events) }] : [];
  }).sort((a, b) => rank(a) - rank(b) || a.faucet.friction - b.faucet.friction);
}

const rank = (c: Candidate) => ({ ready: 0, "likely-claimed": 1, throttled: 2 })[c.status.state];
