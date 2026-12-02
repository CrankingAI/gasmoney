import { allChains, findChain, findToken } from "../chains/registry.ts";
import { formatUnits, type Chain, type Token } from "../chains/types.ts";
import { loadConfig } from "../core/config.ts";
import { GmError, oneLine } from "../core/errors.ts";
import { c, emitJson, isJson, say, spinner, table } from "../core/output.ts";
import { readBalance } from "../core/read.ts";
import { getWallet, listWallets, walletForChain, type WalletRecord } from "../wallet/store.ts";

interface Row {
  wallet: string;
  address: string;
  chain: string;
  token: string;
  raw?: bigint;
  amount?: string;
  error?: string;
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

export async function cmdBalance(chainArg: string | undefined, tokenArg: string | undefined, o: { wallet?: string; all?: boolean; mainnet?: boolean }) {
  const jobs: { w: WalletRecord; chain: Chain; token: Token }[] = [];
  if (chainArg) {
    const chain = findChain(chainArg);
    const w = walletForChain(chain, o.wallet);
    const tokens = tokenArg ? [findToken(chain, tokenArg)] : [chain.native, ...chain.tokens];
    for (const token of tokens) jobs.push({ w, chain, token });
  } else {
    const defs = loadConfig().defaultWallet ?? {};
    const wallets = o.wallet ? [getWallet(o.wallet)] : listWallets().filter((w) => defs[w.family] === w.name);
    if (!wallets.length) return say("no wallets yet. Create one: gm new base-sepolia");
    for (const w of wallets)
      for (const chain of allChains().filter((ch) => ch.curated && ch.family === w.family && !ch.deprecated && (o.mainnet ? true : ch.testnet)))
        for (const token of [chain.native, ...chain.tokens]) jobs.push({ w, chain, token });
  }

  const sp = spinner(`reading ${jobs.length} balance${jobs.length === 1 ? "" : "s"}…`);
  let done = 0;
  const rows = await pool(jobs, 8, async ({ w, chain, token }): Promise<Row> => {
    const base = { wallet: w.name, address: w.address, chain: chain.slug, token: token.symbol };
    try {
      const raw = await readBalance(chain, token, w.address);
      return { ...base, raw, amount: formatUnits(raw, token.decimals) };
    } catch (e) {
      return { ...base, error: e instanceof GmError ? e.message : oneLine(e) };
    } finally {
      sp.update(`reading balances… ${++done}/${jobs.length}`);
    }
  });
  sp.stop();

  // A single explicit read that failed is a failure, not an empty table.
  if (chainArg && tokenArg && rows[0]?.error) throw new GmError(4, rows[0].error);

  const shown = chainArg || o.all ? rows : rows.filter((r) => r.raw && r.raw > 0n);
  if (isJson()) return emitJson({ balances: shown.map(({ raw, ...r }) => ({ ...r, raw: raw?.toString() })) });
  if (!shown.length) {
    say(`all zero across ${jobs.length} balances. Fund one: gm fund base-sepolia usdc`);
  } else {
    say(
      table(
        shown.map((r) => [r.wallet, r.chain, r.token, r.error ? c.red("error") : r.raw ? c.bold(r.amount!) : c.dim(r.amount!)]),
        ["wallet", "chain", "token", "balance"],
      ),
    );
  }
  const errs = rows.filter((r) => r.error);
  if (errs.length && !chainArg) say(c.dim(`(${errs.length} chain${errs.length === 1 ? "" : "s"} unreachable; gm balance <chain> for details)`));
  for (const e of chainArg ? errs : []) say(c.red(`  ${e.chain} ${e.token}: ${e.error}`));
}
