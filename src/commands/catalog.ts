import { cdpCredentials } from "../faucets/cdp.ts";
import { allChains, findChain, findToken } from "../chains/registry.ts";
import { allFaucets, dripsFor, dripSymbol, getFaucet } from "../faucets/registry.ts";
import { append, parseDuration, readLedger, throttleStatus } from "../faucets/ledger.ts";
import { ago, c, emitJson, isJson, say, table } from "../core/output.ts";
import { usageError } from "../core/errors.ts";
import { formatUnits } from "../chains/types.ts";
import { listWallets, walletForChain, getWallet } from "../wallet/store.ts";
import { loadConfig } from "../core/config.ts";

export function cmdChains(o: { all?: boolean; family?: string }) {
  const faucets = allFaucets();
  const chains = allChains().filter((ch) => (o.all || ch.curated) && (!o.family || ch.family === o.family));
  const view = chains.map((ch) => ({
    slug: ch.slug,
    name: ch.name,
    family: ch.family,
    chainId: ch.chainId,
    testnet: ch.testnet,
    tokens: [ch.native.symbol, ...ch.tokens.map((t) => t.symbol)],
    faucets: faucets.filter((f) => f.drips.some((d) => d.chain === ch.slug)).length,
    aliases: ch.aliases,
    deprecated: ch.deprecated,
  }));
  if (isJson()) return emitJson({ chains: view });
  say(
    table(
      view.map((v) => [
        v.deprecated ? c.dim(v.slug) : v.slug,
        v.family,
        String(v.chainId ?? ""),
        v.testnet ? "testnet" : c.yellow("mainnet"),
        v.tokens.join(" "),
        v.faucets ? String(v.faucets) : c.dim("–"),
      ]),
      ["chain", "family", "id", "net", "tokens", "faucets"],
    ),
  );
  const total = allChains().length;
  if (!o.all) say(c.dim(`\n${view.length} curated of ${total} known. gm chains --all for every chain (wallets + balances work on all of them).`));
}

export function cmdFaucets(chainArg: string | undefined, tokenArg: string | undefined, o: { wallet?: string; upgrades?: boolean }) {
  const chain = chainArg ? findChain(chainArg) : undefined;
  const token = chain && tokenArg ? findToken(chain, tokenArg) : undefined;
  const events = readLedger();
  let address: string | undefined;
  try {
    address = chain ? walletForChain(chain, o.wallet).address : o.wallet ? getWallet(o.wallet).address : defaultEvmAddress();
  } catch {
    address = undefined;
  }
  const list = allFaucets().filter((f) => !chain || dripsFor(f, chain, token).length);

  if (o.upgrades) {
    const ups = list.filter((f) => f.api);
    if (isJson()) return emitJson({ upgrades: ups.map((f) => ({ faucet: f.id, ...f.api })) });
    say(c.bold("API upgrade paths") + c.dim(" (skip the browser once you have credentials)\n"));
    for (const f of ups) {
      say(`${c.bold(f.api!.name)} ${c.dim(`← ${f.id}`)}`);
      say(`  needs  ${f.api!.auth}`);
      if (f.api!.env?.length) say(`  env    ${f.api!.env.join(", ")}`);
      if (f.id === "cdp") {
        const cr = cdpCredentials();
        say(`  status ${cr ? c.green(`configured (${cr.source === "env" ? "environment" : "macOS Keychain"}): gm fund uses it automatically`) : c.yellow("not configured: gm apikey cdp --file ~/Downloads/cdp_api_key.json")}`);
      }
      say(`  docs   ${f.api!.docs}`);
      if (f.api!.notes) say(c.dim(`  ${f.api!.notes}`));
      say();
    }
    return;
  }

  const view = list.map((f) => {
    const st = address ? throttleStatus(f, address, events) : undefined;
    return {
      id: f.id,
      name: f.name,
      url: f.url,
      drips: chain ? dripsFor(f, chain, token) : f.drips,
      cooldown: f.cooldown,
      requires: f.requires,
      friction: f.friction,
      status: st?.state,
      until: st?.until?.toISOString(),
      why: st?.why,
      lastTried: st?.lastTried?.toISOString(),
      api: f.api?.name,
      notes: f.notes,
    };
  });
  if (isJson()) return emitJson({ address, faucets: view });
  if (!view.length) return say(`no faucets known${chain ? ` for ${token?.symbol ?? "anything"} on ${chain.slug}` : ""}.`);

  const cdpOn = !!cdpCredentials();
  const statusText = (v: (typeof view)[number]) =>
    v.status === "ready" || !v.status
      ? c.green("ready")
      : `${c.yellow(v.status)} ${c.dim(v.until ? `~${ago(new Date(v.until).getTime() - Date.now())}` : "")}`;
  say(
    table(
      view.map((v) => [
        v.id,
        chain
          ? v.drips.map((d) => `${d.amount ?? "?"} ${dripSymbol(d, chain)}`).join(", ")
          : `${new Set(v.drips.map((d) => d.chain)).size} chains`,
        v.cooldown ? `${v.cooldown.hours}h/${v.cooldown.scope}` : c.dim("?"),
        v.requires.join(", ") || c.dim("–"),
        statusText(v),
        v.api ? (v.id === "cdp" && cdpOn ? c.green("api ✓") : c.cyan("api")) : "",
      ]),
      ["faucet", chain ? "drips" : "covers", "cooldown", "needs", "status", ""],
    ),
  );
  say(c.dim(`\n${address ? `status for ${address}. ` : ""}gm faucets --upgrades for API options · gm throttle <faucet> --for 24h to record a limit`));
}

function defaultEvmAddress(): string | undefined {
  const name = loadConfig().defaultWallet?.evm;
  return name ? getWallet(name).address : listWallets()[0]?.address;
}

export function cmdThrottle(faucetId: string, o: { for?: string; clear?: boolean; wallet?: string; note?: string; chain?: string }) {
  const f = getFaucet(faucetId);
  let address: string | undefined;
  if (f.cooldown?.scope === "address" || o.wallet) {
    const chain = o.chain ? findChain(o.chain) : findChain(f.drips[0]!.chain);
    address = walletForChain(chain, o.wallet).address;
  }
  if (o.clear) {
    append({ t: new Date().toISOString(), type: "clear", faucet: f.id, address });
    if (isJson()) return emitJson({ faucet: f.id, address, cleared: true });
    return say(`${c.green("✔")} cleared throttle state for ${f.name}${address ? ` (${address})` : ""}`);
  }
  const dur = o.for ?? (f.cooldown ? `${f.cooldown.hours}h` : undefined);
  if (!dur) throw usageError(`${f.name} has no known cooldown; say how long: --for 24h`);
  let ms: number;
  try {
    ms = parseDuration(dur);
  } catch (e) {
    throw usageError((e as Error).message);
  }
  const until = new Date(Date.now() + ms);
  append({ t: new Date().toISOString(), type: "throttle", faucet: f.id, address, until: until.toISOString(), note: o.note });
  if (isJson()) return emitJson({ faucet: f.id, address, until: until.toISOString() });
  say(`${c.green("✔")} ${f.name} marked throttled until ${until.toLocaleString()}${address ? ` for ${address}` : " (account/IP-wide)"}`);
}

export function cmdHistory(o: { limit?: number }) {
  const sessions = readLedger().filter((e) => e.type === "session");
  const recent = sessions.slice(-(o.limit ?? 20));
  if (isJson()) return emitJson({ sessions: recent });
  if (!recent.length) return say("no funding sessions yet.");
  const dec = (chain: string, token: string) => {
    try {
      return findToken(findChain(chain), token).decimals;
    } catch {
      return 18;
    }
  };
  say(
    table(
      recent.map((s) => {
        const d = dec(s.chain, s.token);
        const delta = BigInt(s.after) - BigInt(s.before);
        return [
          `${ago(Date.now() - new Date(s.t).getTime())} ago`,
          s.chain,
          s.token,
          `${s.address.slice(0, 6)}…${s.address.slice(-4)}`,
          s.outcome === "funded" ? c.green(`+${formatUnits(delta, d)}`) : c.yellow(s.outcome),
          s.faucets.join(","),
        ];
      }),
      ["when", "chain", "token", "address", "result", "faucets"],
    ),
  );
}
