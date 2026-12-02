#!/usr/bin/env node
import { Command, CommanderError, Option } from "commander";
import { Exit, GmError, oneLine } from "./core/errors.ts";
import { c, emitJson, isJson, note, setJson } from "./core/output.ts";
import { VERSION } from "./version.ts";
import { normalizeArgv } from "./core/argv.ts";
import { cmdNew, cmdWatch, cmdWallets, cmdExport, publicView } from "./commands/wallets.ts";
import { cmdBalance } from "./commands/balance.ts";
import { cmdFund, type FundOpts } from "./commands/fund.ts";
import { cmdChains, cmdFaucets, cmdThrottle, cmdHistory } from "./commands/catalog.ts";
import { cmdDoctor } from "./commands/doctor.ts";
import { cmdApiKey } from "./commands/apikey.ts";

const collect = (v: string, prev: string[] = []) => [...prev, ...v.split(",")];
const int = (v: string) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) throw new GmError(Exit.usage, `expected a positive integer, got '${v}'`);
  return n;
};

function fundOptions(cmd: Command): Command {
  return cmd
    .option("-w, --wallet <name|address>", "wallet name or a bare address (default: the family's default wallet)")
    .option("-f, --faucet <id>", "use these faucets (repeat or comma-separate); see `gm faucets`", collect)
    .option("-n, --max <n>", "open at most n faucets at once (default 3, or GM_MAX_FAUCETS)", int)
    .option("-t, --timeout <duration>", "how long to watch for funds, e.g. 90s, 15m", "10m")
    .option("--force", "also open faucets the ledger thinks are throttled")
    .option("--browser <app>", "browser to open faucets in, e.g. 'Google Chrome' (or GM_BROWSER)")
    .option("--no-open", "print faucet links instead of opening them")
    .option("--no-wait", "open faucets and exit without watching the balance")
    .option("--no-api", "don't claim from faucet APIs even when a key is configured (gm apikey)")
    .option("--api-only", "claim by API only; open no browser")
    .option("--claims <n>", "API claims to make, e.g. 5 for 5 USDC from CDP (default 1)", int);
}

function program(): Command {
  const p = new Command("gm")
    .description("gasmoney: get testnet gas money into your wallets.\nCreates wallets, opens faucets (you solve the CAPTCHA), watches the balance, remembers throttles.")
    .version(VERSION, "-v, --version")
    .option("--json", "print exactly one JSON object on stdout")
    .showSuggestionAfterError(true)
    .configureHelp({ sortSubcommands: false })
    .hook("preAction", (cmd) => setJson(!!cmd.optsWithGlobals().json))
    .addHelpText(
      "after",
      `
Quick start:
  gm new base-sepolia usdc --fund --view   create a testnet wallet, open USDC faucets, show the result
  gm fund base-sepolia                     top up ETH for gas on your default EVM wallet
  gm balance                               non-zero balances across every curated testnet
  gm faucets base-sepolia                  what can fund this chain, and what's throttled
  gm faucets --upgrades                    API options that skip the browser
  gm apikey cdp --file cdp_api_key.json    then fund claims from Coinbase by API (--claims 5 for more)
  gm doctor                                check install → keys → RPC → balance

Exit codes: 0 ok · 1 did not succeed · 2 bad command line · 3 environment (no wallet/keychain) · 4 network
Home: ~/.gasmoney (GASMONEY_HOME). RPC override: GM_RPC_<CHAIN>=<url>, e.g. GM_RPC_BASE_SEPOLIA.`,
    );

  fundOptions(
    p
      .command("new")
      .description("create a wallet for <chain>'s family; optionally fund it and show balances")
      .argument("<chain>", "chain slug, alias or chain id (gm chains)")
      .argument("[token]", "token to fund with --fund (default: native gas token)")
      .option("--name <name>", "wallet name (default: <family>-<n>)")
      .option("--plain", "store the key as plain text: testnet-only, no passphrase, no Keychain")
      .addOption(new Option("--store <kind>", "key storage").choices(["keystore", "plain"]))
      .option("--fund", "open faucets for [token] right away")
      .option("--view", "show balances on <chain> at the end"),
  ).action(async (chain: string, token: string | undefined, o: FundOpts & { name?: string; plain?: boolean; store?: "keystore" | "plain"; fund?: boolean; view?: boolean }) => {
    const created = cmdNew(chain, token, o);
    let fund;
    try {
      if (o.fund) fund = await cmdFund(created.chain.slug, token, o, created.wallet, false);
    } catch (e) {
      // The wallet exists even though funding failed; report it so a retry doesn't make another.
      if (e instanceof GmError) e.data = { ...e.data, wallet: publicView(created.wallet, created.isDefault) };
      throw e;
    }
    if (isJson()) return emitJson({ wallet: publicView(created.wallet, created.isDefault), fund });
    if (o.view) await cmdBalance(created.chain.slug, undefined, { wallet: created.wallet.name });
  });

  fundOptions(
    p
      .command("fund")
      .description("open faucets for <token> on <chain> and watch the balance until it arrives")
      .argument("<chain>", "chain slug, alias or chain id")
      .argument("[token]", "token symbol, e.g. usdc (default: native gas token)")
      .option("--view", "show all balances on <chain> at the end"),
  ).action(async (chain: string, token: string | undefined, o: FundOpts & { view?: boolean }) => {
    const r = await cmdFund(chain, token, o);
    if (o.view && !isJson()) await cmdBalance(r.chain, undefined, { wallet: o.wallet });
  });

  p.command("balance")
    .alias("view")
    .description("show balances: one chain, or non-zero balances across all curated chains")
    .argument("[chain]", "limit to one chain")
    .argument("[token]", "limit to one token")
    .option("-w, --wallet <name|address>", "wallet (default: each family's default wallet)")
    .option("-a, --all", "include zero balances")
    .option("--mainnet", "also read mainnets")
    .action((chain, token, o) => cmdBalance(chain, token, o));

  p.command("watch")
    .description("track an address you already have (no key): fund and view it like any wallet")
    .argument("<chain|family>", "a chain slug or a family (evm, solana)")
    .argument("<address>")
    .option("--name <name>", "wallet name")
    .action((t, a, o) => cmdWatch(t, a, o));

  p.command("wallets")
    .description("list wallets (★ = default for its family)")
    .option("--default <name>", "make <name> the default wallet for its family")
    .action((o) => cmdWallets(o));

  p.command("export")
    .description("print a wallet's private key (for .env files and wallet imports)")
    .argument("<wallet>")
    .option("-y, --yes", "confirm printing an encrypted wallet's key to a terminal")
    .action((w, o) => cmdExport(w, o));

  p.command("apikey")
    .description("store a faucet API key in the macOS Keychain so `fund` can claim without a browser; no args = show status")
    .argument("[provider]", "cdp (Coinbase Developer Platform)")
    .option("--file <path>", "the key JSON the portal downloaded (cdp_api_key.json)")
    .option("--remove", "delete the stored key")
    .action((p, o) => cmdApiKey(p, o));

  p.command("chains")
    .description("chains gasmoney knows (curated by default)")
    .option("-a, --all", `every chain, including the ${"~340"} EVM testnets from viem`)
    .addOption(new Option("--family <family>").choices(["evm", "solana"]))
    .action((o) => cmdChains(o));

  p.command("faucets")
    .description("faucets for a chain/token, with throttle status for your wallet")
    .argument("[chain]")
    .argument("[token]")
    .option("-w, --wallet <name|address>", "whose throttle status to show")
    .option("--upgrades", "list API alternatives to browser faucets and what they need")
    .action((ch, t, o) => cmdFaucets(ch, t, o));

  p.command("throttle")
    .description("record that a faucet rate-limited you, so `fund` skips it (or --clear)")
    .argument("<faucet>", "faucet id (gm faucets)")
    .option("--for <duration>", "how long, e.g. 24h, 90m (default: the faucet's known cooldown)")
    .option("--note <text>", "what the faucet said")
    .option("-w, --wallet <name|address>", "for address-scoped limits")
    .option("--chain <chain>", "chain to resolve the wallet on")
    .option("--clear", "forget throttle state for this faucet")
    .action((f, o) => cmdThrottle(f, o));

  p.command("history")
    .description("recent funding sessions from the ledger")
    .option("-n, --limit <n>", "how many", int)
    .action((o) => cmdHistory(o));

  p.command("doctor")
    .description("check install → config → keys → RPC → a real balance read; stops at the first failure")
    .option("--chain <chain>", "chain to test (default base-sepolia)")
    .option("-w, --wallet <name|address>", "wallet to test")
    .action((o) => cmdDoctor(o));

  p.command("mcp")
    .description("run a Model Context Protocol server on stdio, so coding agents can create, fund and check wallets (no key export)")
    .action(async () => (await import("./mcp/server.ts")).serve());

  return p;
}

async function main() {
  const p = program();
  p.exitOverride();
  p.configureOutput({ writeErr: (s) => process.stderr.write(s) });
  try {
    await p.parseAsync(normalizeArgv(process.argv.slice(2)), { from: "user" });
  } catch (e) {
    if (e instanceof CommanderError) {
      if (e.code === "commander.helpDisplayed" || e.code === "commander.version" || e.code === "commander.help") process.exit(0);
      process.exit(Exit.usage);
    }
    const err = e instanceof GmError ? e : new GmError(Exit.failed, oneLine(e));
    if (isJson()) {
      emitJson({ type: "about:blank", title: err.message, detail: err.hint, status: 0, exitCode: err.code, ...err.data });
    } else {
      note(`${c.red("error:")} ${err.message}`);
      if (err.hint) note(`  ${c.dim("hint:")} ${err.hint}`);
      if (!(e instanceof GmError) && process.env.GM_DEBUG) console.error(e);
    }
    process.exit(err.code);
  }
}

await main();
