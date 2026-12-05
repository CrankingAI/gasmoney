// WebMCP: this page's faucet catalog and balance reader as tools for in-browser AI agents
// (W3C Web Machine Learning CG draft). It draws nothing: it publishes what it registered and
// each tool call (window.__gasmoneyWebMCP and gasmoney:webmcp-* events), and
// webmcp-status.js shows that to the human. Patterns from devpartners.com/webmcp.js.
//
// - Registers into document.modelContext, and into navigator.modelContext when that is a
//   different object: Chromium deprecated it in 150, but bridge extensions still inject their
//   own registry there. Keeps watching ~10 s for contexts that arrive late.
// - execute() returns plain JSON values and returns, never throws, errors an agent can fix:
//   Chromium replaces a thrown message with a generic failure. The one exception is a
//   cancelled call, which is re-thrown, as the WebMCP guidance requires.
// - Descriptions say what a tool does and when to use it; inputs and results are described
//   in inputSchema and outputSchema, and each outputSchema admits the error shape so an agent
//   that validates results still sees the message.
// - The tools exist without WebMCP too: `await gmTool("find_faucets", {chain: "base-sepolia"})`
//   in DevTools runs exactly what an agent would.
// - Keyless and read-only: nothing here sends anything except public RPC reads.
// build.ts lists these tool names in llms.txt and on the page, read from this file: keep each
// tool's `name:` and `title:` on their own lines, as below.
import { addressError, faucetUrl, faucetsFor, loadCatalog, readBalance, resolveToken, toDecimal } from "./lib.js";
import { page } from "./app.js";

const status = { checked: false, registeredInto: [], calls: [], tools: [] };
window.__gasmoneyWebMCP = status;

function emit(type, detail) {
  try {
    document.dispatchEvent(new CustomEvent(`gasmoney:webmcp-${type}`, { detail }));
  } catch {
    // A status event must never break registration or a tool call.
  }
}

// Tool names and call source only, never arguments (an address is personal enough).
function track(name) {
  const call = { tool: name, source: window.__gmCallSource || "agent", at: Date.now() };
  status.calls.push(call);
  emit("call", call);
}

function abortSignalOf(context) {
  const signal = context && context.signal;
  return typeof AbortSignal !== "undefined" && signal instanceof AbortSignal ? signal : undefined;
}

const str = (v, max) => String(v ?? "").trim().slice(0, max);

// ── Catalog lookups ───────────────────────────────────────────────────────
async function catalogOrError() {
  try {
    return { catalog: await loadCatalog() };
  } catch (e) {
    return { error: { ok: false, error: `Couldn't load catalog.json (${e.message}). Reload the page, or fetch /catalog.json directly.` } };
  }
}

const testnets = (catalog) => catalog.chains.filter((c) => c.testnet && !c.deprecated);

/** A testnet by slug, alias, name or chain id; or an error value naming what is accepted. */
function findTestnet(catalog, query) {
  const q = str(query, 80).toLowerCase();
  if (!q) return { error: { ok: false, error: "`chain` is required: a testnet slug such as base-sepolia. Call list_testnets for every slug." } };
  const all = catalog.chains;
  const chain =
    all.find((c) => c.slug === q) ??
    all.find((c) => (c.aliases ?? []).includes(q)) ??
    all.find((c) => c.name.toLowerCase() === q) ??
    all.find((c) => c.chainId !== undefined && String(c.chainId) === q);
  if (!chain) {
    const near = testnets(catalog).filter((c) => c.slug.includes(q.split(/[\s-]/)[0])).map((c) => c.slug);
    return { error: { ok: false, error: `No testnet "${query}".${near.length ? ` Did you mean: ${near.slice(0, 8).join(", ")}?` : ""} Call list_testnets for every slug.` } };
  }
  if (!chain.testnet) return { error: { ok: false, error: `${chain.name} is a mainnet. gasmoney is testnet-only.` } };
  if (chain.deprecated) return { error: { ok: false, error: `${chain.name} is deprecated and no longer funded.` } };
  return { chain };
}

function tokenOrError(chain, symbol) {
  const token = resolveToken(chain, str(symbol, 20));
  if (token) return { token };
  return { error: { ok: false, error: `${chain.name} has no token "${symbol}". Tokens: ${[chain.native, ...chain.tokens].map((t) => t.symbol).join(", ")}.` } };
}

const tokenJson = (t) => ({ symbol: t.symbol, decimals: t.decimals, ...(t.address ? { address: t.address } : { native: true }) });

function faucetJson(catalog, chain, token, f, d, address) {
  const health = catalog.health?.results?.[f.id];
  return {
    id: f.id,
    name: f.name,
    url: faucetUrl(f, chain, token, address),
    amount: d.amount ? `${d.amount} ${token.symbol}` : undefined,
    friction: f.friction,
    frictionMeans: catalog.friction?.[f.friction],
    requires: f.requires,
    cooldown: f.cooldown ? `${f.cooldown.hours}h per ${f.cooldown.scope}` : undefined,
    notes: f.notes,
    claimableByApi: f.api ? { via: f.api.name, auth: f.api.auth } : undefined,
    linkCheck: health ? { status: health.status, checked: catalog.health.checked } : undefined,
    lastVerifiedByHand: f.checked,
  };
}

// ── Result shapes (outputSchema) ──────────────────────────────────────────
const ERROR_RESULT = {
  type: "object",
  properties: { ok: { const: false }, error: { type: "string", description: "What went wrong and how to fix the call." } },
  required: ["ok", "error"],
};
const orError = (success) => ({ anyOf: [success, ERROR_RESULT] });
const TOKEN_SHAPE = {
  type: "object",
  properties: {
    symbol: { type: "string", description: "Pass as `token` to the other tools." },
    decimals: { type: "integer" },
    address: { type: "string", description: "Contract (EVM) or mint (Solana) address." },
    native: { const: true, description: "The chain's gas token." },
  },
  required: ["symbol", "decimals"],
};
const FAUCET_SHAPE = {
  type: "object",
  properties: {
    id: { type: "string" },
    name: { type: "string" },
    url: { type: "string", description: "The faucet's page, address filled in when it takes one. Open it for the user." },
    amount: { type: "string", description: "Typical drip, with the token symbol." },
    friction: { type: "integer", description: "1 (easiest) to 5." },
    frictionMeans: { type: "string" },
    requires: { type: "array", items: { type: "string" }, description: "What the user must do or have: CAPTCHA, login, mainnet balance…" },
    cooldown: { type: "string" },
    notes: { type: "string" },
    claimableByApi: { type: "object", description: "Present when the gasmoney CLI can claim it without a browser." },
    linkCheck: { type: "object", description: "The latest automated check of the faucet's page." },
    lastVerifiedByHand: { type: "string", description: "Date a person last confirmed the faucet works." },
  },
  required: ["id", "name", "friction", "requires"],
};

// ── Tools ─────────────────────────────────────────────────────────────────
const definitions = [
  {
    name: "list_testnets",
    title: "List testnets",
    description:
      "Lists the testnets gasmoney can fund, with their tokens and how many faucets fund each. Call it first " +
      "when you don't know a testnet's slug, which the other tools take as `chain`.",
    inputSchema: {
      type: "object",
      properties: { query: { type: "string", maxLength: 80, description: "Words that must all appear in the slug, name or a token symbol, e.g. \"base\" or \"usdc\"." } },
    },
    outputSchema: orError({
      type: "object",
      properties: {
        ok: { const: true },
        count: { type: "integer" },
        testnets: {
          type: "array",
          items: {
            type: "object",
            properties: {
              slug: { type: "string", description: "Pass as `chain` to the other tools." },
              name: { type: "string" },
              family: { type: "string" },
              chainId: { type: "integer" },
              gasToken: { type: "string" },
              tokens: { type: "array", items: TOKEN_SHAPE, description: "Tokens other than the gas token." },
              faucets: { type: "integer", description: "How many faucets fund this testnet, across its tokens." },
              explorer: { type: "string" },
            },
            required: ["slug", "name", "family", "gasToken", "tokens", "faucets"],
          },
        },
      },
      required: ["ok", "count", "testnets"],
    }),
    annotations: { readOnlyHint: true },
    async execute(args) {
      const { catalog, error } = await catalogOrError();
      if (error) return error;
      const terms = str(args?.query, 80).toLowerCase().split(/\s+/).filter(Boolean);
      const rows = testnets(catalog)
        .map((c) => {
          const tokens = [c.native, ...c.tokens];
          const hay = [c.slug, c.name, c.family, ...(c.aliases ?? []), ...tokens.map((t) => t.symbol)].join(" ").toLowerCase();
          return { c, tokens, hay };
        })
        .filter(({ hay }) => terms.every((t) => hay.includes(t)))
        .map(({ c, tokens }) => ({
          slug: c.slug,
          name: c.name,
          family: c.family,
          chainId: c.chainId,
          gasToken: c.native.symbol,
          tokens: c.tokens.map(tokenJson),
          faucets: tokens.reduce((n, t) => n + faucetsFor(catalog, c, t).length, 0),
          explorer: c.explorer,
        }));
      return { ok: true, count: rows.length, testnets: rows };
    },
  },
  {
    name: "find_faucets",
    title: "Find faucets",
    description:
      "Finds the faucets that fund a token on a testnet, easiest first. Use it when the user needs testnet " +
      "funds. Faucet pages need the user to finish them (CAPTCHA, login), so open them for the user rather " +
      "than trying to complete them.",
    inputSchema: {
      type: "object",
      properties: {
        chain: { type: "string", maxLength: 80, description: "Testnet slug, e.g. base-sepolia (aliases, names and chain ids also work)." },
        token: { type: "string", maxLength: 20, description: "Token symbol, e.g. USDC; the gas token when omitted." },
        address: { type: "string", maxLength: 64, description: "The address to fund, filled into faucet URLs that accept one." },
      },
      required: ["chain"],
    },
    outputSchema: orError({
      type: "object",
      properties: {
        ok: { const: true },
        chain: { type: "string" },
        token: TOKEN_SHAPE,
        faucets: { type: "array", items: FAUCET_SHAPE },
        note: { type: "string", description: "What to do next." },
      },
      required: ["ok", "chain", "token", "faucets"],
    }),
    annotations: { readOnlyHint: true },
    async execute(args) {
      const { catalog, error } = await catalogOrError();
      if (error) return error;
      const c = findTestnet(catalog, args?.chain);
      if (c.error) return c.error;
      const t = tokenOrError(c.chain, args?.token);
      if (t.error) return t.error;
      const address = str(args?.address, 64);
      if (address && addressError(c.chain, address)) return { ok: false, error: addressError(c.chain, address) };
      const found = faucetsFor(catalog, c.chain, t.token).map(({ f, d }) => faucetJson(catalog, c.chain, t.token, f, d, address));
      return {
        ok: true,
        chain: c.chain.slug,
        token: tokenJson(t.token),
        faucets: found,
        note: found.length
          ? "Open a faucet page for the user and let them finish it; then call get_balance (or watch_address) to see the drip land."
          : `No faucet known for ${t.token.symbol} on ${c.chain.name}. Try the gas token, or another testnet.`,
      };
    },
  },
  {
    name: "get_balance",
    title: "Read a balance",
    description:
      "Reads an address's current balance of a testnet token from the chain's public RPC. Use it to check " +
      "whether a faucet drip has landed. Public RPCs rate-limit, so wait a few seconds between calls.",
    inputSchema: {
      type: "object",
      properties: {
        chain: { type: "string", maxLength: 80, description: "Testnet slug, e.g. base-sepolia." },
        address: { type: "string", maxLength: 64, description: "An EVM 0x address, or a Solana base58 address on Solana testnets." },
        token: { type: "string", maxLength: 20, description: "Token symbol, e.g. USDC; the gas token when omitted." },
      },
      required: ["chain", "address"],
    },
    outputSchema: orError({
      type: "object",
      properties: {
        ok: { const: true },
        chain: { type: "string" },
        address: { type: "string" },
        token: TOKEN_SHAPE,
        balance: { type: "string", description: "Exact decimal amount in whole tokens." },
        baseUnits: { type: "string", description: "The same amount in the token's smallest unit." },
        readAt: { type: "string", format: "date-time" },
      },
      required: ["ok", "chain", "address", "token", "balance", "baseUnits"],
    }),
    annotations: { readOnlyHint: true },
    async execute(args, context) {
      const { catalog, error } = await catalogOrError();
      if (error) return error;
      const c = findTestnet(catalog, args?.chain);
      if (c.error) return c.error;
      const t = tokenOrError(c.chain, args?.token);
      if (t.error) return t.error;
      const address = str(args?.address, 64);
      const bad = addressError(c.chain, address);
      if (bad) return { ok: false, error: bad };
      const signal = abortSignalOf(context);
      try {
        const raw = await readBalance(c.chain, t.token, address, signal);
        return {
          ok: true,
          chain: c.chain.slug,
          address,
          token: tokenJson(t.token),
          balance: toDecimal(raw, t.token.decimals),
          baseUnits: raw.toString(),
          readAt: new Date().toISOString(),
        };
      } catch (e) {
        if (signal?.aborted) throw e; // cancelled: re-thrown, not returned as an error value
        return { ok: false, error: `The ${c.chain.name} RPC didn't answer (${e.message}). Public RPCs rate-limit; try again in a few seconds.` };
      }
    },
  },
  {
    name: "watch_address",
    title: "Watch an address on this page",
    description:
      "Shows the user, on this page, the faucets for an address and its balance, updated every few seconds " +
      "until the drip lands (for up to 30 minutes). Use it when the user is on this page and wants to fund an " +
      "address. It fills in the page's \"Fund an address\" form and sends nothing except public RPC balance reads.",
    inputSchema: {
      type: "object",
      properties: {
        chain: { type: "string", maxLength: 80, description: "Testnet slug, e.g. base-sepolia." },
        address: { type: "string", maxLength: 64, description: "The address to fund." },
        token: { type: "string", maxLength: 20, description: "Token symbol, e.g. USDC; the gas token when omitted." },
      },
      required: ["chain", "address"],
    },
    outputSchema: orError({
      type: "object",
      properties: {
        ok: { const: true },
        watching: {
          type: "object",
          properties: { chain: { type: "string" }, token: { type: "string" }, address: { type: "string" } },
          required: ["chain", "token", "address"],
        },
        faucets: { type: "array", items: FAUCET_SHAPE },
        note: { type: "string" },
      },
      required: ["ok", "watching", "faucets"],
    }),
    annotations: { readOnlyHint: false },
    async execute(args, context) {
      const signal = abortSignalOf(context);
      const { catalog, error } = await catalogOrError();
      if (error) return error;
      const c = findTestnet(catalog, args?.chain);
      if (c.error) return c.error;
      const t = tokenOrError(c.chain, args?.token);
      if (t.error) return t.error;
      const address = str(args?.address, 64);
      const ui = await page;
      if (!ui) return { ok: false, error: "This page's watcher didn't load. Use find_faucets and get_balance instead." };
      signal?.throwIfAborted(); // stopped while the page loaded: don't start a watch nobody wants
      const r = await ui.watch(c.chain.slug, t.token.symbol, address);
      if (!r.ok) return r;
      return {
        ok: true,
        watching: { chain: c.chain.slug, token: t.token.symbol, address },
        faucets: faucetsFor(catalog, c.chain, t.token).map(({ f, d }) => faucetJson(catalog, c.chain, t.token, f, d, address)),
        note: "The page now lists these faucets and shows the balance as it changes. The user finishes each faucet in a new tab.",
      };
    },
  },
  {
    name: "get_gasmoney_info",
    title: "About gasmoney and how to install it",
    description:
      "Describes gasmoney and how to install it: the CLI (`gm`), the MCP server for Claude Code, Claude " +
      "Desktop or Cursor, the Claude Code plugin, and the GitHub Action that funds a test wallet in CI. Use it " +
      "when the user wants gasmoney outside this page.",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true },
    async execute() {
      const { catalog, error } = await catalogOrError();
      if (error) return error;
      return {
        ok: true,
        name: "gasmoney",
        version: catalog.version,
        summary:
          "Get testnet gas money into wallets: which faucet funds which testnet and token, plus a CLI that " +
          "creates wallets, opens faucets, claims by API where possible, watches balances and remembers throttles. " +
          "Testnet only. Never asks for a private key.",
        install: catalog.install,
        files: { catalog: new URL("catalog.json", location.href).href, llmsTxt: new URL("llms.txt", location.href).href },
        source: catalog.repo,
      };
    },
  },
];

// The objects agents get. Every call is tracked, and anything unexpected comes back as a
// value: a thrown error would reach the agent only as a generic failure. A cancelled call
// is the exception: it is re-thrown, so the browser knows it was stopped.
const tools = definitions.map(({ annotations, ...d }) => ({
  ...d,
  async execute(args, context) {
    track(d.name);
    try {
      return await d.execute(args ?? {}, context);
    } catch (e) {
      if (abortSignalOf(context)?.aborted) throw e;
      console.error(`gasmoney WebMCP tool ${d.name} failed:`, e);
      return { ok: false, error: `Unexpected failure in ${d.name}: ${e?.message ?? e}` };
    }
  },
  annotations, // after execute, as the WebMCP guidance places it
}));
status.tools = tools.map((t) => ({ name: t.name, title: t.title, description: t.description }));
window.__gasmoneyTools = tools;

// DevTools: await gmTool("find_faucets", { chain: "base-sepolia", token: "usdc" })
window.gmTool = async (name, args) => {
  const tool = tools.find((t) => t.name === name);
  if (!tool) return `Unknown tool "${name}". Available: ${tools.map((t) => t.name).join(", ")}`;
  window.__gmCallSource = "console";
  try {
    return await tool.execute(args ?? {});
  } finally {
    window.__gmCallSource = undefined;
  }
};

function banner(registered) {
  try {
    console.log(
      `%cgasmoney%c ${
        registered
          ? `WebMCP is live: ${tools.length} tools registered for your agent (${tools.map((t) => t.name).join(", ")}).`
          : "This page has WebMCP tools, but this browser doesn't expose document.modelContext."
      }\nTry one here: await gmTool("find_faucets", { chain: "base-sepolia", token: "usdc" })`,
      "background:#0b6b3a;color:#fff;padding:2px 6px;border-radius:4px;font-weight:bold",
      "",
    );
  } catch {
    // A console greeting must never break the page.
  }
}

// ── Registration ──────────────────────────────────────────────────────────
const attempted = new WeakSet(); // marked before trying, so a throwing provider isn't retried

async function registerInto(mc, where) {
  if (!mc || (typeof mc !== "object" && typeof mc !== "function") || attempted.has(mc)) return false;
  attempted.add(mc);
  let ok = false;
  try {
    // registerTool only: provideContext() and unregisterTool() are gone from current WebMCP.
    // A static page never swaps its tools, so no unregister signal is passed.
    if (typeof mc.registerTool === "function") {
      for (const tool of tools) await mc.registerTool(tool);
      ok = true;
    }
  } catch (e) {
    console.error(`gasmoney: WebMCP registration into ${where} failed:`, e);
  }
  if (ok) {
    status.registeredInto.push(where);
    emit("registered", { where, tools: tools.length });
  }
  return ok;
}

async function registerAllPresent() {
  let any = await registerInto(document.modelContext, "document.modelContext");
  if (navigator.modelContext !== document.modelContext) any = (await registerInto(navigator.modelContext, "navigator.modelContext")) || any;
  return any;
}

const firstRegistration = registerAllPresent();
// Tell browser agents to wait for the tools rather than read a partial list (Chrome 160+;
// earlier builds have registerTool without it).
try {
  document.modelContext?.waitForToolsUntil?.(firstRegistration);
} catch {
  // Only a hint to agents; registration goes ahead regardless.
}
firstRegistration.then((now) => {
  status.checked = true;
  emit("ready", { registered: now });
  banner(now);
  // Bridge extensions can inject a context after this script runs: watch ~10 s.
  let left = 40;
  const timer = setInterval(() => {
    if (--left <= 0) clearInterval(timer);
    registerAllPresent().then((late) => late && console.log("gasmoney: a WebMCP context appeared late; tools registered."));
  }, 250);
});
