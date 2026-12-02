import { accessSync, constants, existsSync } from "node:fs";
import { findChain, familyOf } from "../chains/registry.ts";
import { formatUnits } from "../chains/types.ts";
import { loadConfig, resolveBrowser, resolveMaxFaucets, resolveRpc, resolveStore } from "../core/config.ts";
import { Exit, GmError, oneLine, safeUrl, scrub } from "../core/errors.ts";
import { c, emitJson, isJson, say } from "../core/output.ts";
import { home, paths } from "../core/paths.ts";
import { allFaucets } from "../faucets/registry.ts";
import { hasCommand } from "../faucets/launch.ts";
import { CDP_HOST, cdpCredentials, cdpJwt } from "../faucets/cdp.ts";
import { secretsFor } from "../wallet/keychain.ts";
import { verifyKey, walletForChain } from "../wallet/store.ts";
import { VERSION } from "../version.ts";

interface Check {
  name: string;
  ok: boolean | "skip" | "warn";
  detail: string;
  hint?: string;
  ms?: number;
}

/**
 * Walks install → home → config → secret store → wallet key → RPC → balance → faucet launcher,
 * and stops at the first failure so the last line is the thing to fix. Read-only.
 */
export async function cmdDoctor(o: { chain?: string; wallet?: string }) {
  const checks: Check[] = [];
  const push = (ch: Check) => {
    checks.push(ch);
    if (!isJson()) {
      const mark = ch.ok === true ? c.green("✔") : ch.ok === "skip" ? c.dim("–") : ch.ok === "warn" ? c.yellow("!") : c.red("✖");
      say(`${mark} ${c.bold(ch.name.padEnd(10))} ${ch.detail}${ch.ms !== undefined ? c.dim(` (${ch.ms}ms)`) : ""}`);
      if (ch.hint && ch.ok !== true) say(`  ${c.dim("hint:")} ${ch.hint}`);
    }
    return ch.ok !== false;
  };
  const timed = async <T>(fn: () => Promise<T>) => {
    const t0 = performance.now();
    const v = await fn();
    return { v, ms: Math.round(performance.now() - t0) };
  };

  const run = async () => {
    const [maj, min] = process.versions.node.split(".").map(Number) as [number, number];
    if (!push({ name: "install", ok: maj > 22 || (maj === 22 && min >= 18), detail: `gasmoney ${VERSION} on node ${process.versions.node}`, hint: maj < 22 ? "needs Node 22.18+" : undefined })) return;

    const h = home();
    let writable = true;
    try {
      if (existsSync(h.value)) accessSync(h.value, constants.W_OK);
    } catch {
      writable = false;
    }
    if (!push({ name: "home", ok: writable, detail: `${h.value} [${h.source}]${existsSync(h.value) ? "" : c.dim(" (not created yet)")}`, hint: writable ? undefined : "make it writable or set GASMONEY_HOME" })) return;

    let cfg;
    try {
      cfg = loadConfig();
    } catch (e) {
      push({ name: "config", ok: false, detail: (e as GmError).message, hint: (e as GmError).hint });
      return;
    }
    const st = resolveStore(undefined, cfg);
    const mx = resolveMaxFaucets(undefined, cfg);
    const br = resolveBrowser(undefined, cfg);
    push({
      name: "config",
      ok: true,
      detail: `store=${st.value} [${st.source}] · maxFaucets=${mx.value} [${mx.source}] · browser=${br.value ?? "system default"} [${br.source}]`,
    });

    let chain;
    try {
      chain = findChain(o.chain ?? "base-sepolia");
    } catch (e) {
      push({ name: "chain", ok: false, detail: (e as GmError).message, hint: (e as GmError).hint });
      return;
    }

    let wallet;
    try {
      wallet = walletForChain(chain, o.wallet);
    } catch (e) {
      push({ name: "wallet", ok: "warn", detail: (e as GmError).message, hint: (e as GmError).hint });
    }

    if (wallet?.storage === "keystore") {
      try {
        const s = secretsFor(wallet);
        if (!s.available()) throw new GmError(Exit.environment, s.kind === "env" ? "GM_KEYSTORE_PASSPHRASE is not set" : "macOS Keychain is not available here", s.kind === "env" ? "this wallet was created with GM_KEYSTORE_PASSPHRASE; set it" : "this wallet's passphrase is in the Keychain of the Mac that created it");
        push({ name: "secrets", ok: true, detail: s.kind === "env" ? "GM_KEYSTORE_PASSPHRASE [env]" : "macOS Keychain, service 'gasmoney'" });
      } catch (e) {
        push({ name: "secrets", ok: false, detail: (e as GmError).message, hint: (e as GmError).hint });
        return;
      }
    }

    if (wallet) {
      if (wallet.storage === "watch") {
        push({ name: "wallet", ok: true, detail: `${wallet.name} ${wallet.address} (watch-only, no key to check)` });
      } else {
        try {
          const { ms } = await timed(async () => verifyKey(wallet));
          push({ name: "wallet", ok: true, detail: `${wallet.name} ${wallet.address} · ${wallet.storage === "keystore" ? "keystore decrypts" : "plain key loads"}, address matches`, ms });
        } catch (e) {
          push({ name: "wallet", ok: false, detail: `${wallet.name}: ${e instanceof GmError ? e.message : oneLine(e)}`, hint: (e as GmError).hint });
          return;
        }
      }
    }

    const rpc = resolveRpc(chain.slug, chain.rpc, cfg);
    try {
      const { v, ms } = await timed(() => familyOf(chain).head(chain, rpc.value));
      push({ name: "rpc", ok: true, detail: `${chain.slug} ${safeUrl(rpc.value)} [${rpc.source}] · head ${v}`, ms });
    } catch (e) {
      push({ name: "rpc", ok: false, detail: `${chain.slug} ${safeUrl(rpc.value)} [${rpc.source}]: ${scrub(oneLine(e), rpc.value)}`, hint: `try another RPC: ${rpc.envKey}=<url>` });
      return;
    }

    if (wallet) {
      for (const token of [chain.native, ...chain.tokens]) {
        try {
          const { v, ms } = await timed(() => familyOf(chain).balance(chain, token, wallet.address, rpc.value));
          push({ name: "balance", ok: true, detail: `${formatUnits(v, token.decimals)} ${token.symbol}`, ms });
        } catch (e) {
          push({ name: "balance", ok: false, detail: `${token.symbol}: ${scrub(oneLine(e), rpc.value)}`, hint: token.address ? `is ${token.address} right for ${chain.slug}?` : undefined });
          return;
        }
      }
    }

    const opener = process.platform === "darwin" ? "open" : process.platform === "win32" ? "rundll32" : "xdg-open";
    const clip = process.platform === "darwin" ? ["pbcopy"] : process.platform === "win32" ? ["clip"] : ["wl-copy", "xclip", "xsel"];
    const clipOk = clip.some(hasCommand);
    if (!push({ name: "browser", ok: hasCommand(opener), detail: `opener '${opener}'`, hint: `install ${opener} or use gm fund --no-open and click the printed links` })) return;
    push({ name: "clipboard", ok: clipOk ? true : "warn", detail: clipOk ? clip.find(hasCommand)! : "none found", hint: clipOk ? undefined : `install one of: ${clip.join(", ")}` });

    // Faucet API keys are optional; when one is set, prove CDP accepts it with a read that spends no claim.
    const cdp = cdpCredentials();
    if (!cdp) {
      push({ name: "api keys", ok: "skip", detail: "none (optional) · gm apikey cdp lets fund claim from Coinbase without a browser" });
    } else {
      const path = "/platform/v2/evm/accounts";
      try {
        const { v: res, ms } = await timed(() =>
          fetch(`https://${CDP_HOST}${path}?pageSize=1`, { headers: { Authorization: `Bearer ${cdpJwt(cdp, "GET", path)}` }, signal: AbortSignal.timeout(15_000) }),
        );
        const who = `cdp key ${cdp.id.slice(0, 8)}… [${cdp.source}]`;
        if (res.ok) push({ name: "api keys", ok: true, detail: `${who} accepted by CDP`, ms });
        else if (res.status === 401) {
          if (!push({ name: "api keys", ok: false, detail: `${who} rejected by CDP (401)`, hint: "replace it: gm apikey cdp --file <new cdp_api_key.json>", ms })) return;
        } else if (res.status === 403) {
          push({ name: "api keys", ok: "warn", detail: `${who}: CDP answered 403 to a read`, hint: "a key with every permission at None passes this; check the key's IP allowlist in the CDP Portal", ms });
        } else push({ name: "api keys", ok: "warn", detail: `${who}: CDP answered ${res.status} to a read; faucet claims may still work`, ms });
      } catch (e) {
        if (e instanceof GmError) {
          if (!push({ name: "api keys", ok: false, detail: e.message, hint: e.hint })) return;
        } else push({ name: "api keys", ok: "warn", detail: `couldn't reach ${CDP_HOST}: ${oneLine(e)}` });
      }
    }

    const n = allFaucets().filter((f) => f.drips.some((d) => d.chain === chain.slug)).length;
    push({ name: "faucets", ok: n ? true : "warn", detail: `${n} known for ${chain.slug} · ledger ${existsSync(paths.ledger) ? paths.ledger : "(empty)"}` });
  };

  await run();
  const okAll = checks.every((x) => x.ok !== false);
  if (isJson()) emitJson({ ok: okAll, checks });
  // Already reported above; set the code rather than throw, so --json stays one object.
  if (!okAll) process.exitCode = Exit.environment;
}
