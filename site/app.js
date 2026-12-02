// gasmoney site: the "Fund an address" tool, the faucet filter, and copy buttons.
// Keyless: it only reads public balances over each chain's public JSON-RPC.
"use strict";

const $ = (id) => document.getElementById(id);
const POLL_MS = 6000;
const MAX_WATCH_MS = 30 * 60 * 1000;

// ── Copy buttons (Invoker Commands, with a click fallback) ────────────────
const timers = new WeakMap();
let lastMessage = "";

function report(button, ok) {
  const tip = button.nextElementSibling;
  clearTimeout(timers.get(button));
  button.removeAttribute("data-copied");
  button.removeAttribute("data-failed");
  let message = ok ? "Copied" : "Copy failed";
  if (message === lastMessage) message += " "; // VoiceOver skips identical repeats
  lastMessage = message;
  tip.textContent = "";
  button.setAttribute(ok ? "data-copied" : "data-failed", "");
  requestAnimationFrame(() => (tip.textContent = message));
  timers.set(
    button,
    setTimeout(() => {
      button.removeAttribute("data-copied");
      button.removeAttribute("data-failed");
      tip.textContent = "";
    }, 2000),
  );
}

async function writeClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

async function copy(button, target) {
  const text = target.matches("input, textarea") ? target.value : target.innerText.trim();
  if (!text) return;
  report(button, await writeClipboard(text));
}

if ("CommandEvent" in window) {
  document.addEventListener(
    "command",
    (event) => {
      if (event.command === "--copy") copy(event.source, event.target);
    },
    true,
  );
} else {
  document.addEventListener("click", (event) => {
    if (event.defaultPrevented) return;
    const button = event.target.closest('button[command="--copy"]');
    if (!button) return;
    const target = document.getElementById(button.getAttribute("commandfor"));
    if (target) copy(button, target);
  });
}

// ── Faucet filter ─────────────────────────────────────────────────────────
function setupFilter() {
  const input = $("filter");
  const form = $("filter-form");
  if (!input || !form) return;
  form.addEventListener("submit", (e) => e.preventDefault());
  const sections = [...document.querySelectorAll("#faucets section.chain")];
  const matrixRows = [...document.querySelectorAll(".matrix tbody tr")];
  const count = $("filter-count");
  let pending;

  function apply() {
    const terms = input.value.toLowerCase().split(/\s+/).filter(Boolean);
    const matches = (s) => terms.every((t) => s.includes(t));
    let shown = 0;
    for (const sec of sections) {
      const rows = [...sec.querySelectorAll("tbody tr")];
      if (!terms.length || matches(sec.dataset.search || "")) {
        sec.hidden = false;
        rows.forEach((r) => (r.hidden = false));
        if (sec.querySelector("table")) shown++;
        continue;
      }
      // A chain whose name doesn't match still shows the faucet rows that do (e.g. "usdc").
      let any = false;
      for (const r of rows) {
        const hit = matches((sec.dataset.search || "") + " " + (r.dataset.search || ""));
        r.hidden = !hit;
        any ||= hit;
      }
      sec.hidden = !any;
      if (any) shown++;
    }
    for (const r of matrixRows) r.hidden = terms.length > 0 && !matches(r.dataset.search || "");
    count.textContent = terms.length ? `${shown} testnet${shown === 1 ? "" : "s"} match` : "";
  }
  input.addEventListener("input", () => {
    clearTimeout(pending);
    pending = setTimeout(apply, 150);
  });
  if (input.value) apply();
}

// ── Amounts ───────────────────────────────────────────────────────────────
function formatUnits(raw, decimals, maxFraction = 6) {
  const neg = raw < 0n;
  const v = neg ? -raw : raw;
  const base = 10n ** BigInt(decimals);
  const whole = v / base;
  let frac = (v % base).toString().padStart(decimals, "0").slice(0, maxFraction).replace(/0+$/, "");
  if (!frac && v % base !== 0n) frac = "0".repeat(maxFraction - 1) + "1";
  return `${neg ? "-" : ""}${whole.toLocaleString("en-US")}${frac ? "." + frac : ""}`;
}

// ── RPC reads ─────────────────────────────────────────────────────────────
async function rpc(url, method, params) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(12000),
    referrerPolicy: "no-referrer",
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body = await res.json();
  if (body.error) throw new Error(body.error.message || "RPC error");
  return body.result;
}

async function readBalance(chain, token, address) {
  if (chain.family === "solana") {
    if (!token.address) {
      const r = await rpc(chain.rpc, "getBalance", [address, { commitment: "confirmed" }]);
      return BigInt(r.value);
    }
    const r = await rpc(chain.rpc, "getTokenAccountsByOwner", [address, { mint: token.address }, { encoding: "jsonParsed", commitment: "confirmed" }]);
    return r.value.reduce((sum, a) => sum + BigInt(a.account.data.parsed.info.tokenAmount.amount), 0n);
  }
  if (!token.address) return BigInt(await rpc(chain.rpc, "eth_getBalance", [address, "latest"]));
  const data = "0x70a08231" + address.slice(2).toLowerCase().padStart(64, "0");
  const out = await rpc(chain.rpc, "eth_call", [{ to: token.address, data }, "latest"]);
  return out && out !== "0x" ? BigInt(out) : 0n;
}

// ── Fund tool ─────────────────────────────────────────────────────────────
const EVM_ADDR = /^0x[0-9a-fA-F]{40}$/;
const SOL_ADDR = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

function fillUrl(tpl, chain, symbol, address) {
  return tpl
    .replaceAll("{address}", encodeURIComponent(address))
    .replaceAll("{chainId}", String(chain.chainId ?? ""))
    .replaceAll("{chain}", encodeURIComponent(chain.slug))
    .replaceAll("{token}", encodeURIComponent(symbol));
}

function faucetsFor(catalog, chain, token) {
  const isNative = !token.address;
  return catalog.faucets
    .map((f) => ({ f, d: f.drips.find((d) => d.chain === chain.slug && (d.token === token.symbol || (isNative && d.token === "NATIVE"))) }))
    .filter((x) => x.d)
    .sort((a, b) => a.f.friction - b.f.friction || a.f.name.localeCompare(b.f.name));
}

async function setupFund() {
  const form = $("fund-form");
  if (!form) return;
  let catalog;
  try {
    const res = await fetch("catalog.json");
    catalog = await res.json();
  } catch {
    $("address-error").textContent = "Couldn't load catalog.json; reload the page to try again.";
    return;
  }
  const chainSel = $("chain");
  const tokenSel = $("token");
  const addr = $("address");
  const err = $("address-error");
  const stopBtn = $("stop");
  const bySlug = new Map(catalog.chains.map((c) => [c.slug, c]));
  const hasFaucet = (c, t) => faucetsFor(catalog, c, t).length > 0;

  function fillTokens(selected) {
    const chain = bySlug.get(chainSel.value);
    if (!chain) return;
    const tokens = [chain.native, ...chain.tokens];
    tokenSel.replaceChildren(
      ...tokens.map((t) => {
        const o = new Option(`${t.symbol}${t.address ? "" : " (gas)"}${hasFaucet(chain, t) ? "" : " · no faucet known"}`, t.address ? t.symbol : "");
        o.selected = (selected ?? "").toUpperCase() === t.symbol || (!selected && !t.address);
        return o;
      }),
    );
  }
  chainSel.addEventListener("change", () => fillTokens());

  function validate() {
    const chain = bySlug.get(chainSel.value);
    const v = addr.value.trim();
    let msg = "";
    if (!v) msg = "Enter the address to fund.";
    else if (chain.family === "solana" && !SOL_ADDR.test(v)) msg = "That isn't a Solana address: expected 32–44 base58 characters.";
    else if (chain.family !== "solana" && !EVM_ADDR.test(v)) msg = "That isn't an EVM address: expected 0x followed by 40 hex characters.";
    err.textContent = msg;
    addr.setAttribute("aria-invalid", msg ? "true" : "false");
    return !msg;
  }
  addr.addEventListener("input", () => {
    if (addr.getAttribute("aria-invalid") === "true") {
      err.textContent = "";
      addr.setAttribute("aria-invalid", "false");
    }
  });
  addr.addEventListener("blur", () => addr.value && validate());

  let watching;
  function stop(reason) {
    if (!watching) return;
    clearTimeout(watching.timer);
    watching = undefined;
    stopBtn.hidden = true;
    $("poll-state").textContent = reason;
  }
  stopBtn.addEventListener("click", () => stop("Stopped."));

  async function start(fromClick) {
    if (!validate()) {
      addr.focus();
      return;
    }
    stop("");
    const chain = bySlug.get(chainSel.value);
    const symbol = tokenSel.value || chain.native.symbol;
    const token = symbol === chain.native.symbol ? chain.native : chain.tokens.find((t) => t.symbol === symbol);
    const address = addr.value.trim();
    const params = new URLSearchParams({ chain: chain.slug, token: token.symbol.toLowerCase(), address });
    history.replaceState(null, "", `?${params}#fund`);

    $("watch").hidden = false;
    $("watch-what").textContent = `${token.symbol} on ${chain.name}`;
    $("watch-addr").textContent = address;
    $("balance").textContent = "";
    $("cli-equiv").textContent = `gm watch ${chain.slug} ${address}\ngm fund ${chain.slug} ${token.address ? token.symbol.toLowerCase() + " " : ""}-w ${address}`;

    const copied = fromClick ? await writeClipboard(address) : false;
    $("copy-state").textContent = copied
      ? "Address copied: paste it into each faucet page."
      : fromClick
        ? "Couldn't copy automatically; copy the address above."
        : "";

    const list = $("faucet-links");
    const found = faucetsFor(catalog, chain, token);
    list.replaceChildren(
      ...(found.length
        ? found.map(({ f, d }) => {
            const li = document.createElement("li");
            const url = fillUrl(f.urlByChain?.[chain.slug] ?? f.url, chain, token.symbol, address);
            const a = document.createElement("a");
            a.href = /^https:\/\//.test(url) ? url : "#";
            a.target = "_blank";
            a.rel = "noopener noreferrer";
            a.textContent = f.name;
            li.append(a);
            const bits = [d.amount ? `${d.amount} ${token.symbol}` : "", f.requires.length ? f.requires.join(", ") : "paste address", f.cooldown ? `every ${f.cooldown.hours}h per ${f.cooldown.scope}` : ""].filter(Boolean);
            li.append(` · ${bits.join(" · ")}`);
            if (f.notes) {
              const n = document.createElement("div");
              n.className = "hint";
              n.textContent = f.notes;
              li.append(n);
            }
            return li;
          })
        : [Object.assign(document.createElement("li"), { textContent: "No faucet known for this token here. Try the gas token, or another testnet." })]),
    );

    const w = { started: Date.now(), first: undefined, last: undefined, fails: 0, timer: 0 };
    watching = w;
    stopBtn.hidden = false;
    const fmt = (v) => `${formatUnits(v, token.decimals)} ${token.symbol}`;

    async function poll() {
      if (watching !== w) return;
      if (document.hidden) {
        w.timer = setTimeout(poll, POLL_MS);
        return;
      }
      $("poll-state").innerHTML = '<span class="spin" aria-hidden="true"></span> reading the balance…';
      try {
        const v = await readBalance(chain, token, address);
        if (watching !== w) return;
        w.fails = 0;
        if (w.first === undefined) {
          w.first = v;
          $("balance").textContent = `Balance: ${fmt(v)}`;
        } else if (v !== w.last) {
          const delta = v - w.first;
          $("balance").textContent = `${fmt(w.first)} → ${fmt(v)} (${delta >= 0n ? "+" : ""}${formatUnits(delta, token.decimals)})`;
        }
        w.last = v;
        $("poll-state").textContent = `Last read ${new Date().toLocaleTimeString()}; checking every ${POLL_MS / 1000}s.`;
      } catch (e) {
        if (watching !== w) return;
        w.fails++;
        $("poll-state").textContent = `The RPC didn't answer (${e.message}${w.fails > 1 ? `, ${w.fails} tries` : ""}); retrying. Public RPCs rate-limit and some block browser requests.`;
      }
      if (Date.now() - w.started > MAX_WATCH_MS) return stop("Stopped after 30 minutes. Submit again to keep watching.");
      w.timer = setTimeout(poll, w.fails ? Math.min(POLL_MS * 2 ** w.fails, 60000) : POLL_MS);
    }
    poll();
  }

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    start(true);
  });

  // Deep link: ?chain=base-sepolia&token=usdc&address=0x…
  const q = new URLSearchParams(location.search);
  const qc = q.get("chain");
  if (qc && bySlug.has(qc) && [...chainSel.options].some((o) => o.value === qc)) chainSel.value = qc;
  fillTokens(q.get("token") ?? undefined);
  if (q.get("address")) {
    addr.value = q.get("address");
    start(false);
  }
}

setupFilter();
setupFund();
