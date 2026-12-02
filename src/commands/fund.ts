import { emitKeypressEvents } from "node:readline";
import { randomUUID } from "node:crypto";
import { parseUnits } from "viem";
import { findChain, findToken, familyOf } from "../chains/registry.ts";
import { formatUnits, type Chain, type Token } from "../chains/types.ts";
import { erc20Inbound } from "../chains/evm.ts";
import { resolveBrowser, resolveMaxFaucets, resolveRpc } from "../core/config.ts";
import { envError, Exit, failed, GmError, usageError } from "../core/errors.ts";
import { ago, c, emitJson, isJson, say, spinner } from "../core/output.ts";
import { readBalance } from "../core/read.ts";
import { candidates, getFaucet, dripsFor, type Candidate } from "../faucets/registry.ts";
import { append, parseDuration, type LedgerEvent, type LedgerOutcome } from "../faucets/ledger.ts";
import { copyToClipboard, faucetUrl, openUrl } from "../faucets/launch.ts";
import { cdpClaim, cdpCredentials, cdpSupports, type CdpCredentials } from "../faucets/cdp.ts";
import { walletForChain, type WalletRecord } from "../wallet/store.ts";
import { throttleStatus, readLedger } from "../faucets/ledger.ts";

export interface FundOpts {
  wallet?: string;
  faucet?: string[];
  max?: number;
  timeout?: string;
  force?: boolean;
  browser?: string;
  open?: boolean;
  wait?: boolean;
  /** false with --no-api: never call faucet APIs even when keys are configured. */
  api?: boolean;
  /** --api-only: claim by API and open no browser. */
  apiOnly?: boolean;
  /** --claims n: how many API claims to make (CDP drips are small but repeatable). */
  claims?: number;
}

export interface FundResult {
  chain: string;
  token: string;
  wallet: string;
  address: string;
  faucets: { id: string; name: string; url: string; opened: boolean }[];
  api?: { faucet: string; ok: boolean; tx?: string; error?: string }[];
  before: string;
  after?: string;
  delta?: string;
  outcome: "funded" | "timeout" | "cancelled" | "unwatched";
}

/** How much each `+` adds, and how long "time's up" waits for one. */
const EXTEND_MS = 5 * 60_000;
const GRACE_MS = 30_000;

function pick(chain: Chain, token: Token, w: WalletRecord, o: FundOpts, exclude?: string): Candidate[] {
  if (o.faucet?.length) {
    return o.faucet
      .filter((id) => id !== exclude)
      .map((id) => {
        const f = getFaucet(id);
        const d = dripsFor(f, chain, token)[0];
        if (!d) throw usageError(`${f.name} doesn't drip ${token.symbol} on ${chain.slug}`, `gm faucets ${chain.slug}`);
        return { faucet: f, amount: d.amount, status: throttleStatus(f, w.address, readLedger()) };
      });
  }
  const all = candidates(chain, token, w.address).filter((x) => x.faucet.id !== exclude);
  if (!all.length) {
    throw failed(
      `no browser faucet known for ${token.symbol} on ${chain.slug}`,
      `gm faucets ${chain.slug} shows what exists there; gm faucets --upgrades lists API options`,
    );
  }
  const max = resolveMaxFaucets(o.max).value;
  const usable = o.force ? all : all.filter((x) => x.status.state === "ready");
  if (!usable.length) {
    const soonest = all.map((x) => x.status.until?.getTime() ?? Infinity).sort((a, b) => a - b)[0]!;
    throw failed(
      `every ${token.symbol} faucet on ${chain.slug} looks throttled for this ${all.some((x) => x.faucet.cooldown?.scope !== "address") ? "account/IP or address" : "address"}`,
      `soonest retry in ${ago(soonest - Date.now())}; --force opens them anyway; gm faucets ${chain.slug} for details`,
    );
  }
  return usable.slice(0, max);
}

/**
 * Should this run claim from the CDP faucet by API? Only explicit throttles (a 429 we recorded, or
 * `gm throttle cdp`) block it: CDP allows several claims a day, so a recent claim isn't a reason to skip.
 */
function cdpPlan(chain: Chain, token: Token, w: WalletRecord, o: FundOpts): { creds?: CdpCredentials; why?: string; hint?: string } {
  if (o.api === false) return { why: "--no-api" };
  if (o.faucet?.length && !o.faucet.includes("cdp")) return { why: "not in --faucet" };
  if (!cdpSupports(chain, token)) return { why: `the CDP API has no ${token.symbol} faucet on ${chain.slug}`, hint: "it covers ETH/USDC/EURC/cbBTC on base-sepolia and ethereum-sepolia, ETH on ethereum-hoodi, SOL/USDC on solana-devnet" };
  const creds = cdpCredentials();
  if (!creds) return { why: "no CDP API key configured", hint: "gm apikey cdp --file ~/Downloads/cdp_api_key.json   (create one at portal.cdp.coinbase.com → Create API key)" };
  const until = apiThrottledUntil(apiThrottleKey(chain, token), w.address, readLedger());
  if (until && !o.force) return { why: `CDP's daily ${token.symbol} cap on ${chain.slug} was hit; retry after ${until.toLocaleString()}`, hint: "--force tries anyway; gm throttle cdp --clear forgets it" };
  return { creds };
}

/** API caps are per token per chain (10 USDC/day, 1000 ETH drips/day), so the throttle key is too. */
export const apiThrottleKey = (chain: Chain, token: Token) => `cdp-api:${chain.slug}:${token.symbol}`;

export function apiThrottledUntil(key: string, address: string, events: LedgerEvent[], now = new Date()): Date | undefined {
  let until: Date | undefined;
  for (const ev of events) {
    if (ev.type === "clear" && (ev.faucet === "cdp" || ev.faucet === key)) until = undefined;
    else if (ev.type === "throttle" && ev.faucet === key && ev.address?.toLowerCase() === address.toLowerCase()) until = new Date(ev.until);
  }
  return until && until > now ? until : undefined;
}

/** Browser faucets get credit for a claim only if more arrived than the API claims explain. */
export function creditedFaucets(opened: string[], delta: bigint, apiExpected: bigint): string[] {
  return delta > apiExpected ? opened : delta > 0n ? [] : opened;
}

/** When to stop watching. `quietMs` = time since the balance last changed (Infinity if never). */
export function shouldStop(s: { browsers: number; interactive: boolean; delta: bigint; apiExpected: bigint; quietMs: number }): boolean {
  if (!s.browsers) {
    // API only: done once everything claimed has landed, or 30s after the last arrival
    // (in case CDP paid a different amount than the catalog says).
    return s.delta > 0n && (s.delta >= s.apiExpected || s.quietMs > 30_000);
  }
  const browserPaid = s.delta > s.apiExpected; // more arrived than the API claims account for
  if (browserPaid && (s.browsers === 1 || !s.interactive)) return true; // one faucet, or nobody at the keyboard
  return browserPaid && s.quietMs > 120_000; // several: 2 quiet minutes after the last arrival
}

export async function cmdFund(
  chainArg: string,
  tokenArg: string | undefined,
  o: FundOpts,
  walletOverride?: WalletRecord,
  emit = true,
): Promise<FundResult> {
  const chain = findChain(chainArg);
  const token = findToken(chain, tokenArg);
  if (!chain.testnet) throw usageError(`${chain.slug} is a mainnet; gasmoney only funds testnets`);
  const w = walletOverride ?? walletForChain(chain, o.wallet);
  let timeoutMs: number;
  try {
    timeoutMs = parseDuration(o.timeout ?? "10m");
  } catch (e) {
    throw usageError((e as Error).message);
  }
  const claims = o.claims ?? 1;
  if (o.apiOnly && o.api === false) throw usageError("--api-only and --no-api contradict each other");

  const plan = cdpPlan(chain, token, w, o);
  if (o.apiOnly && !plan.creds) throw usageError(`--api-only: ${plan.why}`, plan.hint);
  if (o.claims !== undefined && !plan.creds) throw usageError(`--claims is for API claims, and ${plan.why}`, plan.hint);

  let chosen: Candidate[] = [];
  if (!o.apiOnly) {
    try {
      chosen = pick(chain, token, w, o, plan.creds ? "cdp" : undefined);
    } catch (e) {
      // "no browser faucet" / "all throttled": the API alone can still fund this. Usage errors still stop us.
      if (!(plan.creds && e instanceof GmError && e.code === Exit.failed)) throw e;
    }
  }
  const sym = token.symbol;
  const fmt = (v: bigint) => formatUnits(v, token.decimals);

  const sp0 = spinner(`reading ${sym} balance on ${chain.slug}…`);
  const before = await readBalance(chain, token, w.address).finally(() => sp0.stop());
  const rpc = resolveRpc(chain.slug, chain.rpc).value;
  const startBlock = chain.family === "evm" && token.address ? await familyOf(chain).head(chain, rpc).catch(() => undefined) : undefined;

  if (!isJson()) {
    say(`${c.bold(`${sym} on ${chain.slug}`)} → ${w.name} ${c.cyan(w.address)}`);
    say(c.dim(`  balance now ${fmt(before)} ${sym}`));
  }

  // API claims first: they need no human, and their result shapes what the browser part has to do.
  const apiResults: NonNullable<FundResult["api"]> = [];
  let apiExpected = 0n;
  if (plan.creds) {
    const drip = dripsFor(getFaucet("cdp"), chain, token)[0]?.amount;
    const sp = spinner(`Coinbase CDP API: claiming ${claims > 1 ? `${claims}× ` : ""}${drip ?? ""} ${sym}…`);
    for (let i = 0; i < claims; i++) {
      const r = await cdpClaim(plan.creds, chain, token, w.address);
      apiResults.push(r.ok ? { faucet: "cdp", ok: true, tx: r.tx } : { faucet: "cdp", ok: false, error: r.message });
      if (r.ok) {
        if (drip) apiExpected += parseUnits(drip, token.decimals);
        if (i < claims - 1) await new Promise((res) => setTimeout(res, 1500)); // don't trip the burst limit
        continue;
      }
      if (r.kind === "daily-cap") {
        // CDP's window is a rolling 24h; 24h from now is the safe upper bound.
        append({ t: new Date().toISOString(), type: "throttle", faucet: apiThrottleKey(chain, token), address: w.address, until: new Date(Date.now() + 24 * 3600_000).toISOString(), note: r.message });
      }
      if (r.kind === "auth") {
        sp.stop();
        if (!chosen.length) {
          throw envError(
            `CDP rejected the API key (${r.status}): ${r.message}`,
            r.status === 403
              ? "CDP refused this key. A key with every permission at None works for the faucet (verified 2026-12-01), so check the key wasn't deleted or IP-restricted in the CDP Portal"
              : "check it: gm apikey · replace it: gm apikey cdp --file <new key file>",
          );
        }
      }
      break; // a failure won't fix itself on the next try
    }
    sp.stop();
    if (!isJson()) {
      const okN = apiResults.filter((r) => r.ok).length;
      const firstErr = apiResults.find((r) => !r.ok)?.error;
      const head = `  ${c.cyan("⚡")} ${c.bold("Coinbase CDP API")} ${c.dim("no browser")}`;
      if (okN) say(`${head} ${c.green(`claimed ${okN}× ${drip ?? "?"} ${sym}`)} ${c.dim(apiResults.filter((r) => r.ok).map((r) => r.tx!.slice(0, 12) + "…").join(" "))}`);
      if (firstErr) say(`${okN ? "    " : head + " "}${c.yellow(firstErr)}`);
    }
  }
  const apiOk = apiResults.filter((r) => r.ok).length;
  if (!chosen.length && !apiOk) {
    const err = apiResults.find((r) => !r.ok)?.error ?? "nothing to claim from";
    throw failed(`the CDP API didn't fund ${w.address}: ${err}`, `gm fund ${chain.slug} ${sym.toLowerCase()} --no-api opens browser faucets instead`, {
      fund: { chain: chain.slug, token: sym, wallet: w.name, address: w.address, faucets: [], api: apiResults, before: fmt(before), outcome: "cancelled" },
    });
  }

  const browser = resolveBrowser(o.browser).value;
  const copied = chosen.length ? copyToClipboard(w.address) : false;
  const opened: FundResult["faucets"] = [];
  for (const [i, cand] of chosen.entries()) {
    const url = faucetUrl(cand.faucet, chain, sym, w.address);
    const ok = o.open === false ? false : await openUrl(url, browser);
    opened.push({ id: cand.faucet.id, name: cand.faucet.name, url, opened: ok });
    if (ok && i < chosen.length - 1) await new Promise((r) => setTimeout(r, 400)); // browsers drop rapid-fire opens
  }

  if (!isJson() && chosen.length) {
    if (copied) say(c.dim("  address copied to clipboard"));
    for (const [i, cand] of chosen.entries()) {
      const f = cand.faucet;
      const bits = [cand.amount ? `${cand.amount} ${sym}` : undefined, ...f.requires, f.cooldown ? `${f.cooldown.hours}h/${f.cooldown.scope}` : undefined]
        .filter(Boolean)
        .join(" · ");
      const warn = cand.status.state !== "ready" ? c.yellow(` (${cand.status.state}: ${cand.status.why})`) : "";
      say(`  ${i + 1}. ${c.bold(f.name)} ${c.dim(bits)}${warn}`);
      say(`     ${opened[i]!.opened ? c.dim(opened[i]!.url) : opened[i]!.url}`);
      if (f.notes) say(c.dim(`     ${f.notes}`));
    }
  }

  const session = randomUUID();
  const result: FundResult = {
    chain: chain.slug,
    token: sym,
    wallet: w.name,
    address: w.address,
    faucets: opened,
    ...(apiResults.length ? { api: apiResults } : {}),
    before: fmt(before),
    outcome: "unwatched",
  };
  const record = (outcome: LedgerOutcome, after: bigint, transfers?: { from: string; value: string; tx: string }[]) =>
    append({
      t: new Date().toISOString(),
      type: "session",
      session,
      chain: chain.slug,
      token: sym,
      address: w.address,
      // Only faucets that plausibly paid: an API drip alone must not mark Circle & co. as claimed.
      faucets: creditedFaucets(opened.map((f) => f.id), after - before, apiExpected),
      before: before.toString(),
      after: after.toString(),
      outcome,
      transfers,
      ...(apiResults.length ? { api: { faucet: "cdp", ok: apiOk, failed: apiResults.length - apiOk, tx: apiResults.flatMap((r) => (r.tx ? [r.tx] : [])) } } : {}),
    });
  if (o.wait === false) {
    record("unwatched", before); // remembered as "tried", never as a claim
    if (isJson() && emit) emitJson(result);
    return result;
  }

  // Watch the balance. Keys (interactive only): Enter = done, + = 5 more minutes, q / Ctrl-C = stop.
  const interactive = !!process.stdin.isTTY && process.stderr.isTTY && !isJson();
  let finish: "enter" | "cancel" | undefined;
  let wake: () => void = () => {};
  const started = Date.now();
  let deadline = started + timeoutMs;
  let grace: number | undefined;
  let listenFrom = Infinity;
  const onKey = (str: string | undefined, key: { name?: string; ctrl?: boolean } | undefined) => {
    if (key?.ctrl && key.name === "c") finish = "cancel";
    else if (Date.now() < listenFrom) return; // typeahead from before the watch started (e.g. Enter during "claiming…")
    else if (key?.name === "return" || key?.name === "enter") finish = "enter";
    else if (key?.name === "q" || key?.name === "escape") finish = "cancel";
    else if (str === "+" || str === "=") {
      deadline = Math.max(deadline, Date.now()) + EXTEND_MS;
      grace = undefined;
    } else return;
    wake();
  };
  if (interactive) {
    emitKeypressEvents(process.stdin);
    process.stdin.setRawMode(true); // single keys, no Enter needed for "+"; Ctrl-C arrives as a key, handled above
    process.stdin.on("keypress", onKey);
    process.stdin.resume();
    listenFrom = Date.now() + 300; // buffered keys arrive right after resume(); ignore them
  }
  const onSig = () => ((finish = "cancel"), wake());
  process.once("SIGINT", onSig);

  let current = before;
  let lastChange = 0;
  let lastErr = "";
  let readOk = false;
  const keys = interactive ? c.dim(" · + 5 more min · Enter when done · q to stop") : "";
  const sp = spinner(`waiting for ${sym}… ${fmt(before)}${keys}`);
  try {
    while (!finish) {
      const now = Date.now();
      if (now >= deadline) {
        if (!interactive) break;
        grace ??= now + GRACE_MS; // time's up: give the human a moment to press +
        if (now >= grace) break;
      }
      await new Promise<void>((r) => {
        const timer = setTimeout(r, 4000);
        wake = () => {
          clearTimeout(timer);
          r();
        };
      });
      if (finish) break;
      try {
        const bal = await readBalance(chain, token, w.address);
        lastErr = "";
        readOk = true;
        if (bal !== current) {
          if (bal > current) sp.log(`  ${c.green("+" + fmt(bal - current))} ${sym} arrived (${fmt(before)} → ${fmt(bal)})`);
          current = bal;
          lastChange = Date.now();
        }
      } catch (e) {
        lastErr = e instanceof GmError ? e.message : String(e);
      }
      const quietMs = lastChange ? Date.now() - lastChange : Infinity;
      if (shouldStop({ browsers: opened.length, interactive, delta: current - before, apiExpected, quietMs })) break;
      const funded = current > before;
      const t = Date.now();
      const clock =
        grace !== undefined
          ? c.yellow(`time's up · + to keep watching · stopping in ${Math.max(0, Math.round((grace - t) / 1000))}s`)
          : c.dim(`(${ago(Math.max(0, deadline - t))} left)`);
      sp.update(`waiting for ${sym}… ${fmt(before)}${funded ? ` → ${c.bold(fmt(current))}` : ""} ${clock}${lastErr ? c.yellow(" rpc hiccup") : ""}${keys}`);
    }
  } finally {
    sp.stop();
    if (interactive) {
      process.stdin.removeListener("keypress", onKey);
      process.stdin.setRawMode(false);
    }
    process.removeListener("SIGINT", onSig);
    process.stdin.pause();
  }

  let after: bigint;
  try {
    after = await readBalance(chain, token, w.address);
  } catch (e) {
    // If the RPC never answered while we watched, say so (exit 4) rather than report "no funds".
    if (!readOk) throw e;
    after = current;
  }
  const outcome: FundResult["outcome"] = after > before ? "funded" : finish === "cancel" || finish === "enter" ? "cancelled" : "timeout";
  let transfers: { from: string; value: string; tx: string }[] | undefined;
  if (startBlock !== undefined && token.address && after > before) {
    transfers = await erc20Inbound(rpc, token.address, w.address, startBlock)
      .then((ts) => ts.map((t) => ({ from: t.from, value: t.value.toString(), tx: t.tx })))
      .catch(() => undefined);
  }
  record(outcome, after, transfers);

  Object.assign(result, { after: fmt(after), delta: fmt(after - before), outcome });
  if (outcome === "funded") {
    if (isJson()) {
      if (emit) emitJson({ ...result, transfers });
      return result;
    }
    say(`${c.green("✔")} ${sym} on ${chain.slug}: ${fmt(before)} → ${c.bold(fmt(after))} ${c.green(`(+${fmt(after - before)})`)}`);
    if (chain.explorer) say(c.dim(`  ${chain.explorer.replace(/\/$/, "")}/address/${w.address}`));
    return result;
  }
  // Not funded: one error carries the session details, so --json still prints exactly one object.
  const tried = [...opened.map((f) => f.id), ...(apiOk ? ["cdp (api)"] : [])].join(", ");
  throw failed(
    outcome === "timeout" ? `no ${sym} arrived in ${ago(Date.now() - started)} of watching (still ${fmt(after)})` : `stopped; ${sym} still ${fmt(after)}`,
    outcome === "timeout"
      ? `a claim you finished late can still land: gm balance ${chain.slug}   · watch longer: press + while waiting, or --timeout 20m   · rate-limited? gm throttle <faucet> --for 24h (tried: ${tried})`
      : `if a faucet said you were rate-limited: gm throttle <faucet> --for 24h   (tried: ${tried})`,
    { fund: result },
  );
}
