// Shared by the page (app.js) and the WebMCP tools (webmcp.js), so an agent gets exactly
// what a human sees. Keyless: it only reads catalog.json and public balances.

export const EVM_ADDR = /^0x[0-9a-fA-F]{40}$/;
export const SOL_ADDR = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

let catalogPromise;
/** catalog.json, fetched once per page. A failed fetch is retried on the next call. */
export function loadCatalog() {
  catalogPromise ??= fetch("catalog.json")
    .then((res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    })
    .catch((e) => {
      catalogPromise = undefined;
      throw e;
    });
  return catalogPromise;
}

/** Human-readable amount: grouped, at most `maxFraction` decimals. */
export function formatUnits(raw, decimals, maxFraction = 6) {
  const neg = raw < 0n;
  const v = neg ? -raw : raw;
  const base = 10n ** BigInt(decimals);
  const whole = v / base;
  let frac = (v % base).toString().padStart(decimals, "0").slice(0, maxFraction).replace(/0+$/, "");
  if (!frac && v % base !== 0n) frac = "0".repeat(maxFraction - 1) + "1";
  return `${neg ? "-" : ""}${whole.toLocaleString("en-US")}${frac ? "." + frac : ""}`;
}

/** Exact decimal string, no grouping: for agents. */
export function toDecimal(raw, decimals) {
  const neg = raw < 0n;
  const v = neg ? -raw : raw;
  const base = 10n ** BigInt(decimals);
  const frac = (v % base).toString().padStart(decimals, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${v / base}${frac ? "." + frac : ""}`;
}

async function rpc(url, method, params, signal) {
  const timeout = AbortSignal.timeout(12000);
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: signal && AbortSignal.any ? AbortSignal.any([timeout, signal]) : timeout,
    referrerPolicy: "no-referrer",
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body = await res.json();
  if (body.error) throw new Error(body.error.message || "RPC error");
  return body.result;
}

/** Raw balance (bigint, base units) of `token` (native when it has no address). */
export async function readBalance(chain, token, address, signal) {
  if (chain.family === "solana") {
    if (!token.address) {
      const r = await rpc(chain.rpc, "getBalance", [address, { commitment: "confirmed" }], signal);
      return BigInt(r.value);
    }
    const r = await rpc(chain.rpc, "getTokenAccountsByOwner", [address, { mint: token.address }, { encoding: "jsonParsed", commitment: "confirmed" }], signal);
    return r.value.reduce((sum, a) => sum + BigInt(a.account.data.parsed.info.tokenAmount.amount), 0n);
  }
  if (!token.address) return BigInt(await rpc(chain.rpc, "eth_getBalance", [address, "latest"], signal));
  const data = "0x70a08231" + address.slice(2).toLowerCase().padStart(64, "0");
  const out = await rpc(chain.rpc, "eth_call", [{ to: token.address, data }, "latest"], signal);
  return out && out !== "0x" ? BigInt(out) : 0n;
}

/** Why `address` can't be funded on `chain`, or "" when it can. */
export function addressError(chain, address) {
  if (!address) return "Enter the address to fund.";
  if (chain.family === "solana") return SOL_ADDR.test(address) ? "" : "That isn't a Solana address: expected 32–44 base58 characters.";
  return EVM_ADDR.test(address) ? "" : "That isn't an EVM address: expected 0x followed by 40 hex characters.";
}

/** The chain's token by symbol, case-insensitive; empty, "native" or "gas" means the gas token. */
export function resolveToken(chain, symbol) {
  const s = String(symbol ?? "").trim().toUpperCase();
  if (!s || s === "NATIVE" || s === "GAS" || s === chain.native.symbol.toUpperCase()) return chain.native;
  return chain.tokens.find((t) => t.symbol.toUpperCase() === s);
}

export function fillUrl(tpl, chain, symbol, address) {
  return tpl
    .replaceAll("{address}", encodeURIComponent(address))
    .replaceAll("{chainId}", String(chain.chainId ?? ""))
    .replaceAll("{chain}", encodeURIComponent(chain.slug))
    .replaceAll("{token}", encodeURIComponent(symbol));
}

/** Faucets that drip `token` on `chain`, easiest first. */
export function faucetsFor(catalog, chain, token) {
  const isNative = !token.address;
  return catalog.faucets
    .map((f) => ({ f, d: f.drips.find((d) => d.chain === chain.slug && (d.token === token.symbol || (isNative && d.token === "NATIVE"))) }))
    .filter((x) => x.d)
    .sort((a, b) => a.f.friction - b.f.friction || a.f.name.localeCompare(b.f.name));
}

/** A faucet's page for this chain and token, with the address filled in when the template takes one. */
export function faucetUrl(f, chain, token, address = "") {
  const url = fillUrl(f.urlByChain?.[chain.slug] ?? f.url, chain, token.symbol, address);
  return /^https:\/\//.test(url) ? url : undefined;
}
