/**
 * The tools `gm mcp` offers. Each maps to one `gm --json …` command line; the server runs it as a
 * subprocess, so the MCP layer reuses the CLI's behaviour and JSON contract instead of a second copy.
 *
 * Deliberately absent: export (private keys) and apikey (faucet credentials). Secrets never pass
 * through the agent; the person runs those commands in their own terminal.
 */

type Prop =
  | { type: "string"; description: string; enum?: string[] }
  | { type: "boolean"; description: string; default?: boolean }
  | { type: "integer"; description: string; minimum: number; maximum: number; default?: number };

export interface ToolDef {
  name: string;
  title: string;
  description: string;
  properties: Record<string, Prop>;
  required?: string[];
  readOnly?: boolean;
  /** Build the CLI arguments (after `--json`). Only called with validated args. */
  argv?: (a: Args) => string[];
  /** Subprocess timeout. */
  timeoutMs?: number;
}

export type Args = Record<string, string | boolean | number | undefined>;

const str = (description: string): Prop => ({ type: "string", description });
const bool = (description: string, d?: boolean): Prop => ({ type: "boolean", description, ...(d === undefined ? {} : { default: d }) });

const CHAIN = str("Chain slug, alias or chain id, e.g. base-sepolia, sepolia, 84532, solana-devnet (list_chains shows them).");
const TOKEN = str("Token symbol, e.g. usdc, eurc. Omit for the chain's native gas token (ETH, SOL, …).");
const WALLET = str("Wallet name or a bare address. Omit for the family's default wallet.");

/** `--flag value` when the value is set; `--flag` when a boolean is true. */
const opt = (flag: string, v: string | boolean | number | undefined): string[] =>
  v === undefined || v === false ? [] : v === true ? [flag] : [flag, String(v)];
const pos = (...v: (string | boolean | number | undefined)[]) => v.filter((x) => x !== undefined).map(String);

export const TOOLS: ToolDef[] = [
  {
    name: "list_chains",
    title: "List chains",
    description: "Chains gasmoney knows: slug, family (evm/solana), chain id, native token and known tokens. Curated testnets by default.",
    properties: { all: bool("Include every EVM testnet from viem's list (~340), not just the curated ones.", false) },
    readOnly: true,
    argv: (a) => ["chains", ...opt("--all", a.all)],
  },
  {
    name: "list_faucets",
    title: "List faucets",
    description:
      "Faucets that can fund a chain/token, easiest first, with what each requires (captcha, login, mainnet balance) and throttle status for the wallet. Omit chain for the whole catalog.",
    properties: { chain: CHAIN, token: TOKEN, wallet: WALLET },
    readOnly: true,
    argv: (a) => ["faucets", ...pos(a.chain, a.chain ? a.token : undefined), ...opt("--wallet", a.wallet)],
  },
  {
    name: "get_balance",
    title: "Get balances",
    description:
      "Read balances from the chain. With a chain: every known token on it (or just `token`). Without: non-zero balances of each family's default wallet across all curated testnets (slower).",
    properties: { chain: CHAIN, token: TOKEN, wallet: WALLET, all: bool("Include zero balances in the cross-chain view.", false) },
    readOnly: true,
    argv: (a) => ["balance", ...pos(a.chain, a.chain ? a.token : undefined), ...opt("--wallet", a.wallet), ...opt("--all", a.all)],
    timeoutMs: 90_000,
  },
  {
    name: "list_wallets",
    title: "List wallets",
    description: "Wallets gasmoney holds: name, family, address, how the key is stored, and which is the default per family. Never includes keys.",
    properties: {},
    readOnly: true,
    argv: () => ["wallets"],
  },
  {
    name: "create_wallet",
    title: "Create wallet",
    description:
      "Create a new wallet for the chain's family (EVM or Solana) and return its name and address. The private key stays on this machine (encrypted keystore with the passphrase in the macOS Keychain, or plain text with plain=true, testnet only); it is never returned. The first wallet of a family becomes its default.",
    properties: {
      chain: CHAIN,
      name: str("Wallet name (default: <family>-<n>)."),
      plain: bool("Store the key as plain text (testnet-only, no passphrase). Useful on machines without a Keychain.", false),
    },
    required: ["chain"],
    argv: (a) => ["new", ...pos(a.chain), ...opt("--name", a.name), ...opt("--plain", a.plain)],
  },
  {
    name: "watch_address",
    title: "Watch an address",
    description: "Track an address you already have (no key) so fund and get_balance can use it by name.",
    properties: {
      target: str("A chain slug or a family (evm, solana)."),
      address: str("The address to watch."),
      name: str("Wallet name for it."),
    },
    required: ["target", "address"],
    argv: (a) => ["watch", ...pos(a.target, a.address), ...opt("--name", a.name)],
  },
  {
    name: "fund",
    title: "Fund a wallet",
    description:
      "Start funding a wallet with testnet tokens and return at once; it does not wait for the money. " +
      "If the person stored a Coinbase CDP API key (`gm apikey cdp`), it claims from CDP by API first (base-sepolia, ethereum-sepolia, ethereum-hoodi, solana-devnet). " +
      "Unless api_only, it also opens browser faucets on this machine and copies the address to the clipboard: those need a HUMAN to solve a CAPTCHA or sign in, so tell the person which pages opened and what to do. " +
      "Then call wait_for_balance to see the funds arrive. If a faucet says the person is rate-limited, call record_throttle.",
    properties: {
      chain: CHAIN,
      token: TOKEN,
      wallet: WALLET,
      api_only: bool("Claim by API only; open no browser. Fails if no API key is configured for this chain/token.", false),
      open_browser: bool("Open the faucet pages in the browser. false returns the links instead, for the person to open.", true),
      claims: { type: "integer", description: "API claims to make (CDP gives 1 USDC per claim, 10/day).", minimum: 1, maximum: 10 },
    },
    required: ["chain"],
    argv: (a) => [
      "fund",
      ...pos(a.chain, a.token),
      ...opt("--wallet", a.wallet),
      ...opt("--api-only", a.api_only),
      ...(a.open_browser === false ? ["--no-open"] : []),
      ...opt("--claims", a.claims),
      "--no-wait",
    ],
    timeoutMs: 120_000,
  },
  {
    name: "wait_for_balance",
    title: "Wait for a balance",
    description:
      "Poll one token balance every ~5s until it rises above `above` (default: the balance when the call starts) or the timeout passes. Returns before/after and whether funds arrived. Call again to keep waiting while the person finishes a CAPTCHA.",
    properties: {
      chain: CHAIN,
      token: TOKEN,
      wallet: WALLET,
      above: str("Wait until the balance exceeds this amount in whole tokens, e.g. \"20\". Default: the starting balance."),
      timeout_seconds: { type: "integer", description: "How long to wait.", minimum: 5, maximum: 300, default: 60 },
    },
    required: ["chain"],
    readOnly: true,
  },
  {
    name: "record_throttle",
    title: "Record a throttle",
    description:
      "Record that a faucet rate-limited the person, so fund skips it until the cooldown ends (or clear=true to forget it). Use the faucet id from list_faucets.",
    properties: {
      faucet: str("Faucet id, e.g. circle, cdp, alchemy."),
      for: str("How long, e.g. 24h, 90m. Default: the faucet's known cooldown."),
      note: str("What the faucet said."),
      wallet: WALLET,
      chain: str("Chain to resolve the wallet on (for address-scoped limits)."),
      clear: bool("Forget throttle state for this faucet instead.", false),
    },
    required: ["faucet"],
    argv: (a) => ["throttle", ...pos(a.faucet), ...opt("--for", a.for), ...opt("--note", a.note), ...opt("--wallet", a.wallet), ...opt("--chain", a.chain), ...opt("--clear", a.clear)],
  },
  {
    name: "history",
    title: "Funding history",
    description: "Recent funding sessions from the local ledger: which faucets were tried, what arrived, and outcomes.",
    properties: { limit: { type: "integer", description: "How many sessions.", minimum: 1, maximum: 100 } },
    readOnly: true,
    argv: (a) => ["history", ...opt("--limit", a.limit)],
  },
  {
    name: "doctor",
    title: "Check setup",
    description: "Check install → config → keys → RPC → a real balance read, stopping at the first failure. Use when something else failed unexpectedly.",
    properties: { chain: str("Chain to test (default base-sepolia)."), wallet: WALLET },
    readOnly: true,
    argv: (a) => ["doctor", ...opt("--chain", a.chain), ...opt("--wallet", a.wallet)],
    timeoutMs: 90_000,
  },
];

export function inputSchema(t: ToolDef) {
  return { type: "object", properties: t.properties, ...(t.required?.length ? { required: t.required } : {}), additionalProperties: false };
}

/** Check args against the tool's schema. Every string must be non-empty, single-line, and not start with '-', so no value can turn into a flag. */
export function validate(t: ToolDef, raw: unknown): { ok: true; args: Args } | { ok: false; error: string } {
  if (raw !== undefined && (typeof raw !== "object" || raw === null || Array.isArray(raw))) return { ok: false, error: "arguments must be an object" };
  const given = (raw ?? {}) as Record<string, unknown>;
  const args: Args = {};
  for (const [k, v] of Object.entries(given)) {
    const p = Object.hasOwn(t.properties, k) ? t.properties[k] : undefined;
    if (!p) return { ok: false, error: `unknown argument '${k}'` };
    if (v === undefined || v === null) continue;
    if (p.type === "string") {
      if (typeof v !== "string") return { ok: false, error: `'${k}' must be a string` };
      const s = v.trim();
      if (!s) return { ok: false, error: `'${k}' must not be empty` };
      if (s.startsWith("-")) return { ok: false, error: `'${k}' must not start with '-'` };
      if (s.length > 200 || /[\r\n\0]/.test(s)) return { ok: false, error: `'${k}' must be a single line of at most 200 characters` };
      args[k] = s;
    } else if (p.type === "boolean") {
      if (typeof v !== "boolean") return { ok: false, error: `'${k}' must be true or false` };
      args[k] = v;
    } else {
      if (typeof v !== "number" || !Number.isInteger(v) || v < p.minimum || v > p.maximum) return { ok: false, error: `'${k}' must be an integer from ${p.minimum} to ${p.maximum}` };
      args[k] = v;
    }
  }
  for (const r of t.required ?? []) if (args[r] === undefined) return { ok: false, error: `'${r}' is required` };
  return { ok: true, args };
}
