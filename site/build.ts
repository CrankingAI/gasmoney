/**
 * Build the gasmoney website: a static, keyless page generated from the same faucet
 * catalog and chain registry the CLI uses.
 *
 *   node site/build.ts [--out <dir>]      (default: site/dist)
 *
 * Writes index.html, app.js, catalog.json, llms.txt, favicon.svg and health.txt.
 * If data/faucet-health.json exists (written by the scheduled link check), each faucet
 * gets a reachability marker. Nothing here reads the user's home dir, Keychain or ledger.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { CATALOG } from "../src/faucets/catalog.ts";
import { allChains } from "../src/chains/registry.ts";
import { cdpSupports } from "../src/faucets/cdp.ts";
import { VERSION } from "../src/version.ts";
import type { Chain, Token } from "../src/chains/types.ts";
import type { Faucet } from "../src/faucets/types.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..");
export const REPO = "https://github.com/CrankingAI/gasmoney";
/** Public address of the site. gasmoney.dev redirects (302, path kept) to the App Service Builder
 *  URL until Builder supports custom domains; then it will serve the site directly. */
export const SITE_URL = process.env.GM_SITE_URL ?? "https://gasmoney.dev";

// ── Escaping ──────────────────────────────────────────────────────────────
const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
/** Escape text for HTML element content and quoted attribute values. */
export const esc = (s: unknown): string => String(s ?? "").replace(/[&<>"']/g, (ch) => ENTITIES[ch]!);
/** Only https links from the catalog become hrefs; anything else is dropped. */
export const safeHref = (u: string): string | undefined => (/^https:\/\/[^\s"'<>]+$/.test(u) ? u : undefined);

// ── Health data (optional) ────────────────────────────────────────────────
export type HealthStatus = "ok" | "blocked" | "gone" | "down";
export interface FaucetHealth {
  checked: string;
  results: Record<string, { url: string; status: HealthStatus; http?: number; error?: string; ms?: number }>;
}
const HEALTH_LABEL: Record<HealthStatus, { text: string; icon: string; tone: string; title: string }> = {
  ok: { text: "reachable", icon: "●", tone: "ok", title: "the page answered the link check" },
  blocked: { text: "bot-blocked", icon: "◐", tone: "warn", title: "the page refused an automated check; status unknown, probably fine" },
  down: { text: "down", icon: "○", tone: "bad", title: "no answer, or a server error, at the last check" },
  gone: { text: "gone", icon: "✕", tone: "bad", title: "404/410 at the last check: the page moved or was removed" },
};

export function readHealth(file: string): FaucetHealth | undefined {
  if (!existsSync(file)) return undefined;
  try {
    const v = JSON.parse(readFileSync(file, "utf8")) as FaucetHealth;
    if (typeof v?.checked !== "string" || typeof v.results !== "object" || !v.results) return undefined;
    const results: FaucetHealth["results"] = {};
    for (const [id, r] of Object.entries(v.results)) if (r && r.status in HEALTH_LABEL) results[id] = r;
    return { checked: v.checked, results };
  } catch {
    return undefined;
  }
}

// ── Catalog shaping ───────────────────────────────────────────────────────
const FRICTION = ["", "captcha only", "proof-of-work or unverified", "account login", "mainnet balance or history", "connects a browser wallet / social"];

/** Testnets the site lists: curated, not deprecated. */
export const siteChains = (): Chain[] => allChains().filter((c) => c.curated && c.testnet && !c.deprecated);

const dripSymbol = (token: string, chain: Chain) => (token === "NATIVE" ? chain.native.symbol : token);
const faucetLink = (f: Faucet, chain: Chain, token: string) =>
  (f.urlByChain?.[chain.slug] ?? f.url)
    .replaceAll("{address}", "")
    .replaceAll("{chainId}", String(chain.chainId ?? ""))
    .replaceAll("{chain}", encodeURIComponent(chain.slug))
    .replaceAll("{token}", encodeURIComponent(token));

interface Row {
  faucet: Faucet;
  gives: { symbol: string; amount?: string; api: boolean }[];
}

function rowsFor(chain: Chain): Row[] {
  return CATALOG.flatMap((f) => {
    const drips = f.drips.filter((d) => d.chain === chain.slug);
    if (!drips.length) return [];
    return [
      {
        faucet: f,
        gives: drips.map((d) => {
          const symbol = dripSymbol(d.token, chain);
          const token = symbol === chain.native.symbol ? chain.native : chain.tokens.find((t) => t.symbol === symbol);
          return { symbol, amount: d.amount, api: f.id === "cdp" && !!token && cdpSupports(chain, token) };
        }),
      },
    ];
  }).sort((a, b) => a.faucet.friction - b.faucet.friction || a.faucet.name.localeCompare(b.faucet.name));
}

export function catalogJson(now: Date, health?: FaucetHealth) {
  const chains = allChains().filter((c) => c.curated);
  const tokenJson = (c: Chain, t: Token) => ({ ...t, cdpApi: cdpSupports(c, t) });
  return {
    name: "gasmoney",
    version: VERSION,
    generatedAt: now.toISOString(),
    repo: REPO,
    notes: "Testnet faucets gasmoney knows, and the chains/tokens they fund. Faucets change often; `checked` says when each was last verified by hand.",
    friction: Object.fromEntries(FRICTION.map((v, i) => [i, v]).filter(([, v]) => v)),
    chains: chains.map((c) => ({
      slug: c.slug,
      name: c.name,
      family: c.family,
      chainId: c.chainId,
      testnet: c.testnet,
      deprecated: c.deprecated,
      rpc: c.rpc,
      explorer: c.explorer,
      aliases: c.aliases,
      native: tokenJson(c, c.native),
      tokens: c.tokens.map((t) => tokenJson(c, t)),
    })),
    faucets: CATALOG,
    health: health ?? null,
    install: INSTALL,
  };
}

// ── HTML pieces ───────────────────────────────────────────────────────────
const tag = (t: string) => {
  const [kind, detail] = t.split(":", 2);
  const label = detail ? `${kind}: ${detail}` : kind;
  return `<li class="tag tag-${esc(kind)}">${esc(label)}</li>`;
};

const cooldown = (f: Faucet) =>
  f.cooldown ? `${f.cooldown.hours >= 24 && f.cooldown.hours % 24 === 0 ? `${f.cooldown.hours / 24}d` : `${f.cooldown.hours}h`} <span class="muted">per ${esc(f.cooldown.scope)}</span>` : `<span class="muted">—</span>`;

function healthCell(f: Faucet, health?: FaucetHealth): string {
  const r = health?.results[f.id];
  if (!r) return `<span class="muted">not checked</span>`;
  const h = HEALTH_LABEL[r.status];
  const detail = r.http ? ` (HTTP ${r.http})` : r.error ? ` (${r.error})` : "";
  return `<span class="health tone-${h.tone}" title="${esc(h.title + detail)}"><span aria-hidden="true">${h.icon}</span> ${esc(h.text)}</span>`;
}

function chainSection(chain: Chain, health?: FaucetHealth): string {
  const rows = rowsFor(chain);
  const tokens = [chain.native, ...chain.tokens];
  const search = [chain.slug, chain.name, ...chain.aliases, chain.chainId ?? "", ...tokens.map((t) => t.symbol)].join(" ").toLowerCase();
  const tokenList = tokens
    .map((t) => (t.address ? `<li><b>${esc(t.symbol)}</b> <code title="${esc(t.address)}">${esc(t.address.slice(0, 6))}…${esc(t.address.slice(-4))}</code></li>` : `<li><b>${esc(t.symbol)}</b> <span class="muted">native</span></li>`))
    .join("");
  const explorer = chain.explorer && safeHref(chain.explorer);
  const caption = `${esc(chain.name)} faucets`;
  const body = rows.length
    ? `<div class="table-wrapper" tabindex="0" role="region" aria-labelledby="cap-${esc(chain.slug)}">
<table class="faucets${health ? " with-health" : ""}">
<caption id="cap-${esc(chain.slug)}" class="visually-hidden">${caption}</caption>
<thead><tr><th scope="col">Faucet</th><th scope="col">Gives</th><th scope="col">Needs</th><th scope="col">Cooldown</th>${health ? `<th scope="col">Link check</th>` : ""}</tr></thead>
<tbody>
${rows
  .map(({ faucet: f, gives }) => {
    const href = safeHref(faucetLink(f, chain, gives[0]?.symbol ?? chain.native.symbol));
    const rowSearch = [f.id, f.name, ...gives.map((g) => g.symbol), ...f.requires].join(" ").toLowerCase();
    const name = href ? `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(f.name)}</a>` : esc(f.name);
    return `<tr data-faucet="${esc(f.id)}" data-search="${esc(rowSearch)}">
<th scope="row">${name}<span class="friction" title="friction ${f.friction} of 5: ${esc(FRICTION[f.friction] ?? "")}">friction ${f.friction}/5</span></th>
<td data-label="Gives"><ul class="gives">${gives
      .map((g) => `<li><b>${esc(g.symbol)}</b>${g.amount ? ` ${esc(g.amount)}` : ""}${g.api ? ` <span class="pill" title="gm fund claims this by API with a CDP key">API</span>` : ""}</li>`)
      .join("")}</ul></td>
<td data-label="Needs"><ul class="tags">${f.requires.length ? f.requires.map(tag).join("") : `<li class="tag">paste address</li>`}</ul></td>
<td data-label="Cooldown">${cooldown(f)}</td>${health ? `\n<td data-label="Link check">${healthCell(f, health)}</td>` : ""}
</tr>`;
  })
  .join("\n")}
</tbody>
</table>
</div>`
    : `<p class="muted">No faucet known yet. <a href="${REPO}/issues">Know one? Open an issue.</a></p>`;
  return `<section class="chain" id="chain-${esc(chain.slug)}" data-search="${esc(search)}" aria-labelledby="h-${esc(chain.slug)}">
<header class="chain-head">
<h3 id="h-${esc(chain.slug)}">${esc(chain.name)}</h3>
<p class="chain-meta"><code>${esc(chain.slug)}</code>${chain.chainId ? ` <span class="muted">chain id ${chain.chainId}</span>` : ""}${explorer ? ` · <a href="${esc(explorer)}" target="_blank" rel="noopener noreferrer">explorer</a>` : ""}</p>
<ul class="tokens" aria-label="Tokens gasmoney knows on ${esc(chain.name)}">${tokenList}</ul>
</header>
${body}
</section>`;
}

function matrix(chains: Chain[]): string {
  /** One matrix cell: how many faucets give `symbol` on `chain`, and whether one claims by API. */
  const cell = (chain: Chain, symbol: string, label: string, prefix = "") => {
    const known = symbol === chain.native.symbol || chain.tokens.some((t) => t.symbol === symbol);
    if (!known) return `<td data-label="${esc(label)}" class="muted">${prefix}<span aria-hidden="true">·</span><span class="visually-hidden">not on this chain</span></td>`;
    const rows = rowsFor(chain).filter((r) => r.gives.some((g) => g.symbol === symbol));
    const api = rows.some((r) => r.gives.some((g) => g.symbol === symbol && g.api));
    const n = rows.length;
    return `<td data-label="${esc(label)}">${prefix}${n ? `<a href="#chain-${esc(chain.slug)}">${n} faucet${n === 1 ? "" : "s"}</a>` : `<span class="muted">none</span>`}${api ? ` <span class="pill">API</span>` : ""}</td>`;
  };
  return `<div class="table-wrapper matrix-wrap" tabindex="0" role="region" aria-labelledby="matrix-cap">
<table class="matrix">
<caption id="matrix-cap">Faucets per testnet and token</caption>
<thead><tr><th scope="col">Testnet</th><th scope="col">Gas token</th><th scope="col">USDC</th><th scope="col">EURC</th></tr></thead>
<tbody>
${chains
  .map((c) => {
    const search = [c.slug, c.name, ...c.aliases, c.native.symbol, ...c.tokens.map((t) => t.symbol)].join(" ").toLowerCase();
    return `<tr data-search="${esc(search)}"><th scope="row"><a href="#chain-${esc(c.slug)}">${esc(c.name)}</a></th>${cell(c, c.native.symbol, "Gas token", `<span class="sym">${esc(c.native.symbol)}</span> `)}${cell(c, "USDC", "USDC")}${cell(c, "EURC", "EURC")}</tr>`;
  })
  .join("\n")}
</tbody>
</table>
</div>`;
}

const codeBlock = (id: string, label: string, code: string) => `<div class="code">
<pre tabindex="0"><code id="${id}">${esc(code)}</code></pre>
<span class="copy"><button type="button" class="copy-button" command="--copy" commandfor="${id}" aria-label="Copy ${esc(label)}"><span class="icon" aria-hidden="true"></span></button><span class="tip" role="status"></span></span>
</div>`;

const QUICK_START = `gm new base-sepolia usdc --fund --view   # create a testnet wallet, open USDC faucets, show the result
gm fund base-sepolia                     # top up ETH for gas on your default EVM wallet
gm balance                               # non-zero balances across every curated testnet
gm faucets base-sepolia                  # what can fund this chain, and what's throttled
gm faucets --upgrades                    # API options that skip the browser
gm apikey cdp --file cdp_api_key.json    # then fund claims from Coinbase by API
gm doctor                                # check install → keys → RPC → balance`;

const ACTION = `- uses: CrankingAI/gasmoney@v1
  id: gas
  with:
    chain: base-sepolia
    token: usdc
    address: \${{ vars.WALLET }}
    claims: 1
    cdp-api-key-id: \${{ secrets.CDP_API_KEY_ID }}
    cdp-api-key-secret: \${{ secrets.CDP_API_KEY_SECRET }}
- run: echo "tx \${{ steps.gas.outputs.tx }}, amount \${{ steps.gas.outputs.amount }}"`;

/** Install commands: shown on the page, and in catalog.json for agents (get_gasmoney_info). */
const INSTALL = {
  requires: "Node.js 22.18 or later",
  cli: "npm i -g gasmoney",
  once: "npx gasmoney <command>",
  quickStart: QUICK_START,
  mcpServer: "claude mcp add gasmoney -- npx -y gasmoney mcp",
  claudeCodePlugin: "claude plugin marketplace add CrankingAI/gasmoney\nclaude plugin install gasmoney@gasmoney",
  githubAction: ACTION,
};

// ── WebMCP and origin trials ──────────────────────────────────────────────
/** The page's WebMCP tools, read from site/webmcp.js so the page and llms.txt can't drift from it. */
export function webmcpTools(): { name: string; title: string }[] {
  const src = readFileSync(join(HERE, "webmcp.js"), "utf8");
  return [...src.matchAll(/^ {4}name: "([a-z_]+)",\n {4}title: "([^"]+)",$/gm)].map((m) => ({ name: m[1]!, title: m[2]! }));
}

export interface OriginTrial {
  browser: "chrome" | "edge";
  feature: string;
  origin: string;
  token: string;
  /** YYYY-MM-DD the token stops working. */
  expires: string;
}
/** WebMCP origin-trial tokens (site/origin-trials.json): one per browser, each tied to one origin. */
export function originTrials(file = join(HERE, "origin-trials.json")): OriginTrial[] {
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as OriginTrial[]) : [];
}

const FAVICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#0b6b3a"/><path d="M16 5c-4.5 6.2-8 10.6-8 14.6a8 8 0 0 0 16 0C24 15.6 20.5 11.2 16 5z" fill="#fff"/><path d="M13 20.5a3.2 3.2 0 0 0 3 3" stroke="#0b6b3a" stroke-width="2" fill="none" stroke-linecap="round"/></svg>
`;

const CSS = `
:root{
  --bg:#fbfbf8;--fg:#1b1d1f;--muted:#565c63;--border:#cfd3cc;--surface:#fff;--surface-2:#f1f3ee;
  --accent:#0b6b3a;--accent-fg:#fff;--ok:#0b6b3a;--warn:#7a4f00;--bad:#a4161a;--focus:#0b57d0;
  color-scheme:light dark;accent-color:var(--accent);
  font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;line-height:1.5;
}
@media (prefers-color-scheme:dark){:root{
  --bg:#111315;--fg:#e8eae6;--muted:#a7adb3;--border:#3a4044;--surface:#1a1d20;--surface-2:#22262a;
  --accent:#5fd39a;--accent-fg:#06140d;--ok:#5fd39a;--warn:#f0c060;--bad:#ff8f8f;--focus:#8ab4f8;
}}
*,*::before,*::after{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg)}
a{color:var(--accent);text-underline-offset:.15em}
:focus-visible{outline:3px solid var(--focus);outline-offset:2px}
code,pre{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:.9em}
.wrap{max-inline-size:76rem;margin-inline:auto;padding-inline:clamp(1rem,4vw,2rem)}
.skip{position:absolute;inset-inline-start:1rem;inset-block-start:-4rem}
.skip:focus{inset-block-start:1rem;background:var(--surface);padding:.5rem 1rem;z-index:10}
.site-head{border-block-end:1px solid var(--border);background:var(--surface)}
.site-head .wrap{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:.5rem 1.5rem;padding-block:.75rem}
.brand{display:flex;align-items:center;gap:.5rem;font-weight:700;font-size:1.25rem;color:var(--fg);text-decoration:none}
.brand img{inline-size:1.75rem;block-size:1.75rem}
nav ul{display:flex;flex-wrap:wrap;gap:.25rem 1.25rem;list-style:none;margin:0;padding:0}
nav a{display:inline-block;padding-block:.5rem}
.hero{padding-block:2.5rem 1rem}
.hero h1{font-size:clamp(1.75rem,4vw,2.75rem);line-height:1.15;margin:0 0 .5rem;text-wrap:balance}
.hero p{max-inline-size:46rem;font-size:1.1rem;margin:.25rem 0}
.stats{display:flex;flex-wrap:wrap;gap:.5rem 1.5rem;list-style:none;padding:0;margin:1rem 0 0;color:var(--muted)}
.stats b{color:var(--fg)}
main section.block{padding-block:2rem;border-block-end:1px solid var(--border)}
h2{font-size:1.5rem;margin:0 0 .75rem}
.muted{color:var(--muted)}
.lede{max-inline-size:46rem;margin-block:0 1rem}
.visually-hidden{position:absolute;clip-path:inset(50%);overflow:hidden;width:1px;height:1px;margin:-1px;padding:0;border:0;white-space:nowrap}
/* Forms */
.fund-form{display:grid;gap:1rem;grid-template-columns:repeat(auto-fit,minmax(min(100%,14rem),1fr));align-items:end;max-inline-size:60rem}
.field{display:flex;flex-direction:column;gap:.25rem}
.field.wide{grid-column:1/-1}
label{font-weight:600}
.hint{font-size:.875rem;color:var(--muted)}
input,select,button{font:inherit;font-size:max(1rem,1em)}
input,select{min-block-size:48px;padding:.6rem .75rem;border:1px solid var(--muted);border-radius:.5rem;background:var(--surface);color:var(--fg);inline-size:100%}
input:user-invalid,input[aria-invalid=true]{border-color:var(--bad);border-width:2px}
.btn{min-block-size:48px;padding:.6rem 1.25rem;border-radius:.5rem;border:1px solid var(--accent);background:var(--accent);color:var(--accent-fg);font-weight:600;cursor:pointer}
.btn.secondary{background:transparent;color:var(--accent)}
.actions{display:flex;flex-wrap:wrap;gap:.75rem;grid-column:1/-1}
.error{color:var(--bad);font-weight:600;margin:0}
.error:empty{display:none}
.watch{margin-block-start:1.5rem;padding:1rem 1.25rem;border:1px solid var(--border);border-radius:.75rem;background:var(--surface);max-inline-size:60rem}
.watch[hidden]{display:none}
.balance{font-size:clamp(1.25rem,3vw,1.75rem);font-weight:700;font-variant-numeric:tabular-nums;margin:.25rem 0;overflow-wrap:anywhere}
.delta{color:var(--ok)}
.addr{overflow-wrap:anywhere}
.watch ol{padding-inline-start:1.25rem}
.watch li{margin-block:.35rem}
.spin{display:inline-block;inline-size:.7em;block-size:.7em;border-radius:50%;border:2px solid var(--muted);border-inline-end-color:transparent;animation:spin 1s linear infinite;vertical-align:-.05em}
@keyframes spin{to{transform:rotate(1turn)}}
@media (prefers-reduced-motion:reduce){.spin{animation:none;border-inline-end-color:var(--muted);opacity:.6}}
/* Tables */
.table-wrapper{overflow:auto;max-inline-size:100%;container-type:inline-size;border:1px solid var(--border);border-radius:.5rem;background:var(--surface)}
.matrix-wrap{max-block-size:min(34rem,75vh)}
table{border-collapse:separate;border-spacing:0;inline-size:100%}
caption{text-align:start;font-weight:600;padding:.6rem .75rem}
th,td{text-align:start;vertical-align:top;padding:.5rem .75rem;border-block-start:1px solid var(--border)}
thead th{position:sticky;inset-block-start:0;z-index:1;background:var(--surface-2);font-size:.875rem}
tbody th{position:sticky;inset-inline-start:0;background:var(--surface);font-weight:600}
.matrix td,.matrix th{white-space:nowrap}
.sym{font-weight:600;margin-inline-end:.25rem}
.friction{display:block;font-size:.8rem;font-weight:400;color:var(--muted)}
ul.gives,ul.tags,ul.tokens{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:.25rem .5rem}
.tag{font-size:.8rem;padding:.05rem .45rem;border:1px solid var(--border);border-radius:999px;background:var(--surface-2)}
.pill{font-size:.7rem;font-weight:700;padding:.05rem .4rem;border-radius:999px;background:var(--accent);color:var(--accent-fg);vertical-align:.1em}
.health{white-space:nowrap;font-size:.875rem}
.tone-ok{color:var(--ok)}.tone-warn{color:var(--warn)}.tone-bad{color:var(--bad)}
@container (width < 600px){
  table.faucets,table.faucets tbody,table.faucets tr,table.faucets th,table.faucets td{display:block}
  table.faucets thead{display:none}
  table.faucets tr{border-block-start:1px solid var(--border);padding-block:.25rem}
  table.faucets tbody th{position:static;border:0}
  table.faucets td{border:0;padding-block:.15rem}
  table.faucets td::before{content:attr(data-label) ": ";font-size:.8rem;color:var(--muted)}
}
/* Faucet listing */
search{display:block;max-inline-size:30rem;margin-block-end:1rem}
.chain{margin-block:1.75rem}
.chain[hidden],tr[hidden]{display:none}
.chain-head{display:flex;flex-wrap:wrap;align-items:baseline;gap:.25rem 1rem;margin-block-end:.5rem}
.chain-head h3{margin:0;font-size:1.2rem}
.chain-meta{margin:0}
.tokens{font-size:.875rem}
/* Code + copy */
.code{position:relative;margin-block:.5rem 1.25rem;max-inline-size:60rem}
pre{margin:0;padding:.85rem 3.25rem .85rem 1rem;overflow:auto;background:var(--surface-2);border:1px solid var(--border);border-radius:.5rem}
.copy{position:absolute;inset-block-start:.4rem;inset-inline-end:.4rem}
.copy-button{min-inline-size:2.25rem;min-block-size:2.25rem;border-radius:.4rem;border:1px solid var(--border);background:var(--surface);color:var(--fg);cursor:pointer;display:grid;place-items:center}
.copy-button .icon::before{content:"⧉"}
.copy-button[data-copied] .icon::before{content:"✓"}
.copy-button[data-failed] .icon::before{content:"!"}
.tip{position:absolute;inset-block-start:calc(100% + .25rem);inset-inline-end:0;font-size:.8rem;padding:.1rem .45rem;border-radius:.3rem;background:var(--fg);color:var(--bg);opacity:0;transition:opacity .15s;white-space:nowrap;pointer-events:none}
.tip:not(:empty){opacity:1}
.grid2{display:grid;gap:0 2rem;grid-template-columns:repeat(auto-fit,minmax(min(100%,26rem),1fr))}
h3.sub{font-size:1.05rem;margin:1rem 0 .25rem}
footer{padding-block:2rem;color:var(--muted);font-size:.9rem}
.tools{padding-inline-start:1.2rem}
.tools li{margin-block:.35rem}
.tools .tags .pill{margin-inline-start:.4rem}
.pill.called{background:var(--warn);color:var(--bg)}
#webmcp-support[data-state=live]{color:var(--ok);font-weight:600}
.agent-notice{position:fixed;inset:auto 1rem 1rem auto;margin:0;max-inline-size:min(24rem,calc(100vw - 2rem));padding:.75rem 1rem;border:2px solid var(--accent);border-radius:.6rem;background:var(--surface);color:var(--fg);box-shadow:0 .5rem 1.5rem rgb(0 0 0/.2);display:flex;gap:.75rem;align-items:center}
.agent-notice[hidden],.agent-notice[popover]:not(:popover-open){display:none}
.agent-notice p{margin:0}
.agent-notice .btn{min-block-size:44px;padding:.4rem .9rem}
@media (prefers-reduced-motion:no-preference){.agent-notice:popover-open{animation:notice-in .2s ease-out}}
@keyframes notice-in{from{opacity:0;translate:0 .5rem}}
`;

export function indexHtml(now: Date, health?: FaucetHealth, trials: OriginTrial[] = []): string {
  const chains = siteChains();
  const listed = chains.filter((c) => rowsFor(c).length);
  const unlisted = chains.filter((c) => !rowsFor(c).length);
  const shownFaucets = new Set(chains.flatMap((c) => rowsFor(c).map((r) => r.faucet.id)));
  const others = CATALOG.filter((f) => !shownFaucets.has(f.id));
  const checked = CATALOG.map((f) => f.checked).filter(Boolean).sort().at(-1);
  const tools = webmcpTools();
  const testnetOptions = listed.map((c) => `<option value="${esc(c.slug)}"${c.slug === "base-sepolia" ? " selected" : ""}>${esc(c.name)}</option>`).join("");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'; style-src 'unsafe-inline'; img-src 'self' data:; connect-src 'self' https:; base-uri 'none'; form-action 'self'; object-src 'none'">
<meta name="referrer" content="strict-origin-when-cross-origin">
${trials.map((t) => `<meta http-equiv="origin-trial" content="${esc(t.token)}">`).join("\n")}
<title>gasmoney: testnet faucets for every chain, and a CLI that uses them</title>
<meta name="description" content="Which faucet funds which testnet and token: ${CATALOG.length} faucets across ${listed.length} testnets. Paste an address, open the faucets, watch the balance arrive. No keys, no wallet connect.">
<link rel="icon" href="favicon.svg" type="image/svg+xml">
<link rel="alternate" type="application/json" href="catalog.json" title="gasmoney faucet catalog">
<style>${CSS}</style>
<script type="module" src="app.js"></script>
<script type="module" src="webmcp-status.js"></script>
<script type="module" src="webmcp.js"></script>
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header class="site-head">
<div class="wrap">
<a class="brand" href="./"><img src="favicon.svg" alt="" width="28" height="28">gasmoney</a>
<nav aria-label="Main"><ul><li><a href="#fund">Fund an address</a></li><li><a href="#faucets">Faucets</a></li><li><a href="#install">Install</a></li><li><a href="#agents">Agents</a></li><li><a href="${REPO}">GitHub</a></li></ul></nav>
</div>
</header>
<main id="main">
<div class="wrap">
<section class="hero" aria-labelledby="title">
<h1 id="title">Testnet gas money, without the faucet hunt</h1>
<p>Which faucet funds which testnet and token, what each one asks of you, and a one-page tool that watches the balance arrive. The <a href="#install">gasmoney CLI</a> does the same from your terminal, creates the wallets, and remembers which faucets throttled you.</p>
<p class="muted">Keyless: this page never asks for a private key or a wallet connection. It only reads public balances from each chain's public RPC.</p>
<ul class="stats"><li><b>${CATALOG.length}</b> faucets</li><li><b>${listed.length}</b> testnets with a faucet</li><li>catalog checked <b>${esc(checked ?? "")}</b></li>${health ? `<li>links checked <b><time datetime="${esc(health.checked)}">${esc(health.checked.slice(0, 10))}</time></b></li>` : ""}</ul>
</section>

<section class="block" id="fund" aria-labelledby="fund-h">
<h2 id="fund-h">Fund an address</h2>
<p class="lede">Pick a testnet and token, paste the address to fund. The address goes on your clipboard, the faucets for it are listed easiest first, and the balance is polled until the drip lands.</p>
<noscript><p class="error">This tool needs JavaScript. The faucet list below works without it.</p></noscript>
<form id="fund-form" class="fund-form" action="#fund" method="get" aria-labelledby="fund-h" novalidate>
<div class="field"><label for="chain">Testnet</label><select id="chain" name="chain">${testnetOptions}</select></div>
<div class="field"><label for="token">Token</label><select id="token" name="token"><option value="">gas token</option></select></div>
<div class="field wide"><label for="address">Address <span aria-hidden="true">*</span></label>
<input id="address" name="address" type="text" required autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false" enterkeyhint="go" aria-describedby="address-hint address-error" placeholder="0x… or a Solana address">
<span id="address-hint" class="hint">EVM: 0x followed by 40 hex characters. Solana: a base58 address (32–44 characters).</span>
<p id="address-error" class="error" aria-live="polite"></p></div>
<div class="actions"><button class="btn" type="submit">Copy address, list faucets, watch balance</button><button class="btn secondary" type="button" id="stop" hidden>Stop watching</button></div>
</form>
<div id="watch" class="watch" hidden aria-labelledby="watch-h">
<h3 id="watch-h" class="sub">Watching <span id="watch-what"></span></h3>
<p class="addr muted"><code id="watch-addr"></code></p>
<p class="balance" id="balance" aria-live="polite" aria-atomic="true"></p>
<p class="muted" id="poll-state"></p>
<p id="copy-state" role="status"></p>
<ol id="faucet-links"></ol>
<p class="hint">From a terminal instead:</p>
<div class="code"><pre tabindex="0"><code id="cli-equiv"></code></pre><span class="copy"><button type="button" class="copy-button" command="--copy" commandfor="cli-equiv" aria-label="Copy the gasmoney command"><span class="icon" aria-hidden="true"></span></button><span class="tip" role="status"></span></span></div>
</div>
</section>

<section class="block" id="faucets" aria-labelledby="faucets-h">
<h2 id="faucets-h">Faucets by testnet</h2>
<p class="lede">Friction runs 1–5: ${FRICTION.slice(1).map((v, i) => `<b>${i + 1}</b> ${esc(v)}`).join(" · ")}. <span class="pill">API</span> means <code>gm fund</code> can claim it without a browser once you add a free Coinbase Developer Platform key.${health ? ` Link check from <time datetime="${esc(health.checked)}">${esc(health.checked.slice(0, 10))}</time>: “bot-blocked” means the page refused an automated visit, which says little about whether it works for you.` : ""}</p>
<search>
<form id="filter-form" action="#faucets">
<label for="filter">Filter by testnet or token</label>
<input id="filter" name="q" type="search" autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false" placeholder="e.g. base, usdc, solana" aria-describedby="filter-count">
<p id="filter-count" class="hint" role="status"></p>
</form>
</search>
${matrix(listed)}
${listed.map((c) => chainSection(c, health)).join("\n")}
${unlisted.length ? `<section class="chain" aria-labelledby="h-nofaucet" data-search="${esc(unlisted.map((c) => `${c.slug} ${c.name}`).join(" ").toLowerCase())}"><h3 id="h-nofaucet">Testnets with no faucet known yet</h3><p>${unlisted.map((c) => `${esc(c.name)} <code>${esc(c.slug)}</code>`).join(" · ")}. Balances and wallets still work in the CLI. <a href="${REPO}/issues">Know a faucet?</a></p></section>` : ""}
${others.length ? `<section class="chain" aria-labelledby="h-other"><h3 id="h-other">Other faucets</h3><ul>${others.map((f) => `<li data-faucet="${esc(f.id)}">${safeHref(f.url) ? `<a href="${esc(f.url)}" target="_blank" rel="noopener noreferrer">${esc(f.name)}</a>` : esc(f.name)}</li>`).join("")}</ul></section>` : ""}
</section>

<section class="block" id="install" aria-labelledby="install-h">
<h2 id="install-h">Install</h2>
<p class="lede">The CLI creates wallets (keys stay on your machine: encrypted keystore with the passphrase in the macOS Keychain, or plain text for throwaway testnet keys), opens these faucets for you to solve the CAPTCHA, watches the balance, and remembers throttles. Needs Node.js 22.18 or later.</p>
<div class="grid2">
<div>
<h3 class="sub">CLI</h3>
${codeBlock("c-install", "install command", `${INSTALL.cli}      # or run it once: ${INSTALL.once}`)}
<h3 class="sub">Quick start</h3>
${codeBlock("c-quick", "quick start commands", INSTALL.quickStart)}
</div>
<div>
<h3 class="sub">MCP server (Claude Code, Claude Desktop, Cursor…)</h3>
${codeBlock("c-mcp", "MCP setup command", INSTALL.mcpServer)}
<h3 class="sub">Claude Code plugin (skill + MCP)</h3>
${codeBlock("c-plugin", "plugin install commands", INSTALL.claudeCodePlugin)}
<h3 class="sub">GitHub Action: fund a test wallet in CI</h3>
<p class="hint">Claims from the Coinbase CDP faucet by API; outputs <code>tx</code> and <code>amount</code>.</p>
${codeBlock("c-action", "GitHub Action YAML", INSTALL.githubAction)}
</div>
</div>
</section>

<section class="block" id="agents" aria-labelledby="agents-h">
<h2 id="agents-h">For AI agents</h2>
<p class="lede">This page registers <a href="https://github.com/webmachinelearning/webmcp">WebMCP</a> tools, so an AI agent in your browser can look up faucets, read balances and start the watcher above without scraping the page. Each one is read-only apart from filling in this page's form, and none needs a key. When an agent calls one, the tool's name shows here and in the corner of the page; its arguments are never shown.</p>
<p id="webmcp-support" class="muted" data-state="checking">This needs JavaScript; without it, agents can still read <a href="llms.txt">llms.txt</a> and <a href="catalog.json">catalog.json</a>.</p>
<ul class="tools" id="webmcp-tools">
${tools.map((t) => `<li data-tool="${esc(t.name)}"><code>${esc(t.name)}</code>: ${esc(t.title)}<span class="tags"></span></li>`).join("\n")}
</ul>
<p class="hint">Try a tool from DevTools, in any browser: <code>await gmTool("find_faucets", { chain: "base-sepolia", token: "usdc" })</code></p>
<p>Agents outside a browser: <a href="llms.txt">llms.txt</a>, the full <a href="catalog.json">catalog.json</a> (chains, token addresses, RPCs, faucets, limits, install commands), and the <a href="#install">MCP server</a>, which also creates wallets and claims by API.</p>
</section>
</div>
</main>
<footer>
<div class="wrap">
<p>gasmoney ${esc(VERSION)} · built <time datetime="${now.toISOString()}">${now.toISOString().slice(0, 10)}</time> · <a href="${REPO}">source on GitHub</a> · MIT</p>
<p>Testnet tokens have no value. Faucets change often; amounts and gates were checked by hand and may have moved since. This site has no cookies, analytics or third-party scripts.</p>
<p id="webmcp-line"></p>
</div>
</footer>
<div id="agent-notice" class="agent-notice" popover="manual" role="region" aria-label="AI agent activity" hidden>
<p id="agent-notice-text"></p>
<button type="button" class="btn secondary" id="agent-notice-dismiss">Dismiss</button>
</div>
<div id="webmcp-live" class="visually-hidden" aria-live="polite"></div>
</body>
</html>
`;
}

export function llmsTxt(now: Date): string {
  const chains = siteChains().filter((c) => rowsFor(c).length);
  const lines = chains.map((c) => {
    const parts = rowsFor(c).map((r) => `${r.faucet.id} (${r.gives.map((g) => `${g.symbol}${g.amount ? " " + g.amount : ""}${g.api ? ", API" : ""}`).join("; ")})`);
    return `- ${c.slug}${c.chainId ? ` (chain id ${c.chainId})` : ""}: ${parts.join(", ")}`;
  });
  return `# gasmoney

> Get testnet gas money into wallets: which faucet funds which testnet and token, plus a CLI (\`gm\`), an MCP server and a GitHub Action that create wallets, open faucets, claim by API where possible, watch balances and remember throttles. Testnet only.

Site: ${SITE_URL} · version ${VERSION}, generated ${now.toISOString()}. Source: ${REPO}

## Data

- [catalog.json](${SITE_URL}/catalog.json): every curated chain (slug, chainId, RPC, explorer, native token, token contract addresses and decimals) and every faucet (URL, per-chain URLs, drips and amounts, cooldown and its scope, requirements, friction 1-5, API upgrade). \`health\` holds the latest automated link check when present.

## Use it

- CLI: \`npm i -g gasmoney\` (or \`npx gasmoney\`). \`gm new base-sepolia usdc --fund --view\`, \`gm fund <chain> [token] -w <name|address>\`, \`gm balance\`, \`gm faucets <chain> [token]\`. Add \`--json\` for one JSON object on stdout. Exit codes: 0 ok, 1 failed, 2 usage, 3 environment, 4 network.
- Browser faucets need a human (CAPTCHA). Claims without a browser: \`gm apikey cdp --file cdp_api_key.json\` once, then \`gm fund base-sepolia usdc --api-only\`.
- MCP server (stdio): \`claude mcp add gasmoney -- npx -y gasmoney mcp\`. It never returns private keys.
- Claude Code plugin: \`claude plugin marketplace add CrankingAI/gasmoney\`, then \`claude plugin install gasmoney@gasmoney\`.
- GitHub Action: \`uses: CrankingAI/gasmoney@v1\` with inputs chain, token, address, claims, cdp-api-key-id, cdp-api-key-secret; outputs tx, amount.

## In the browser (WebMCP)

The page at ${SITE_URL} registers these tools with document.modelContext (and navigator.modelContext) for in-browser agents. They are keyless and read-only, except that watch_address fills in the page's own form.

${webmcpTools().map((t) => `- ${t.name}: ${t.title}`).join("\n")}

## Faucets by testnet

${lines.join("\n")}
`;
}

// ── Build ─────────────────────────────────────────────────────────────────
export interface BuildOptions {
  now?: Date;
  /** Path to faucet-health.json; default data/faucet-health.json at the repo root. */
  healthFile?: string;
  /** Path to origin-trials.json; default site/origin-trials.json. */
  originTrialsFile?: string;
}

const SCRIPTS = ["app.js", "lib.js", "webmcp.js", "webmcp-status.js"];

export function buildSite(outDir: string, o: BuildOptions = {}): string[] {
  const now = o.now ?? new Date();
  const health = readHealth(o.healthFile ?? join(ROOT, "data", "faucet-health.json"));
  const trials = originTrials(o.originTrialsFile);
  const soon = Date.now() + 30 * 86_400_000;
  for (const t of trials) {
    if (Date.parse(t.expires) < soon) process.stderr.write(`warning: the ${t.browser} origin-trial token for ${t.origin} expires ${t.expires}\n`);
  }
  mkdirSync(outDir, { recursive: true });
  const files: Record<string, string> = {
    "index.html": indexHtml(now, health, trials),
    "catalog.json": JSON.stringify(catalogJson(now, health), null, 2) + "\n",
    "llms.txt": llmsTxt(now),
    "favicon.svg": FAVICON,
    "health.txt": "OK\n",
  };
  for (const [name, body] of Object.entries(files)) writeFileSync(join(outDir, name), body);
  for (const f of SCRIPTS) copyFileSync(join(HERE, f), join(outDir, f));
  return [...Object.keys(files), ...SCRIPTS];
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { out: { type: "string", default: join(HERE, "dist") }, health: { type: "string" } } });
  const out = resolve(values.out!);
  const written = buildSite(out, { healthFile: values.health });
  process.stdout.write(`gasmoney site ${VERSION}: wrote ${written.length} files to ${out}\n`);
}
