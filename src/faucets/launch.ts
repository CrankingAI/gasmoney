import { spawn, spawnSync } from "node:child_process";
import type { Chain } from "../chains/types.ts";
import type { Faucet } from "./types.ts";

/** Fill a faucet URL template. Unknown placeholders are left out rather than sent literally. */
export function faucetUrl(f: Faucet, chain: Chain, token: string, address: string): string {
  const tpl = f.urlByChain?.[chain.slug] ?? f.url;
  return tpl
    .replaceAll("{address}", encodeURIComponent(address))
    .replaceAll("{chainId}", String(chain.chainId ?? ""))
    .replaceAll("{chain}", encodeURIComponent(chain.slug))
    .replaceAll("{token}", encodeURIComponent(token));
}

/**
 * Open a URL in a browser. Resolves false when the opener is missing or exits non-zero
 * (e.g. `open -a NoSuchBrowser`); an opener still running after 3s counts as success.
 */
export function openUrl(url: string, browser?: string): Promise<boolean> {
  if (!/^https:\/\//.test(url)) return Promise.resolve(false); // only ever hand https URLs to the OS opener
  let cmd: string;
  let args: string[];
  if (process.platform === "darwin") {
    cmd = "open";
    args = browser ? ["-a", browser, url] : [url];
  } else if (process.platform === "win32") {
    cmd = "rundll32";
    args = ["url.dll,FileProtocolHandler", url];
  } else {
    cmd = browser ?? "xdg-open";
    args = [url];
  }
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(cmd, args, { stdio: "ignore", detached: true });
    } catch {
      return resolve(false);
    }
    const timer = setTimeout(() => {
      child.unref();
      resolve(true);
    }, 3000);
    child.on("error", () => (clearTimeout(timer), resolve(false)));
    child.on("exit", (code) => (clearTimeout(timer), resolve(code === 0)));
  });
}

/** Put text on the clipboard so the human can paste the address into each faucet. */
export function copyToClipboard(text: string): boolean {
  const tries: [string, string[]][] =
    process.platform === "darwin"
      ? [["pbcopy", []]]
      : process.platform === "win32"
        ? [["clip", []]]
        : [
            ["wl-copy", []],
            ["xclip", ["-selection", "clipboard"]],
            ["xsel", ["--clipboard", "--input"]],
          ];
  for (const [cmd, args] of tries) {
    const r = spawnSync(cmd, args, { input: text, stdio: ["pipe", "ignore", "ignore"] });
    if (r.status === 0) return true;
  }
  return false;
}

export function hasCommand(cmd: string): boolean {
  const r = spawnSync(process.platform === "win32" ? "where" : "which", [cmd], { stdio: "ignore" });
  return r.status === 0;
}
