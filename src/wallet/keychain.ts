import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { envError } from "../core/errors.ts";

const SERVICE = "gasmoney";

export interface Secrets {
  kind: "macos-keychain" | "env";
  available(): boolean;
  /** Create and store a fresh random passphrase for `account`; returns it. */
  create(account: string): string;
  get(account: string): string;
  remove(account: string): void;
}

/** macOS Keychain via /usr/bin/security. The passphrase goes over stdin, never argv, so `ps` can't see it. */
const macos: Secrets = {
  kind: "macos-keychain",
  available: () => process.platform === "darwin",
  create(account) {
    const pass = randomBytes(32).toString("base64url"); // [A-Za-z0-9_-]: safe inside security -i quoting
    const r = spawnSync("/usr/bin/security", ["-i"], {
      input: `add-generic-password -U -s ${SERVICE} -a "${account}" -l "gasmoney ${account}" -w "${pass}"\n`,
      encoding: "utf8",
    });
    if (r.status !== 0 || /error/i.test(r.stderr ?? "")) {
      throw envError(`could not save passphrase to macOS Keychain: ${(r.stderr || r.stdout || "").trim()}`);
    }
    return pass;
  },
  get(account) {
    try {
      return execFileSync("/usr/bin/security", ["find-generic-password", "-s", SERVICE, "-a", account, "-w"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      }).trimEnd();
    } catch (e) {
      const msg = String((e as { stderr?: string }).stderr ?? e).trim();
      throw envError(`no Keychain entry for '${account}' (service ${SERVICE}): ${msg}`, "was the wallet created on this Mac?");
    }
  },
  remove(account) {
    spawnSync("/usr/bin/security", ["delete-generic-password", "-s", SERVICE, "-a", account], { stdio: "ignore" });
  },
};

/** Fallback for Linux/Windows/CI: one passphrase from the environment for all keystores. */
const fromEnv: Secrets = {
  kind: "env",
  available: () => !!process.env.GM_KEYSTORE_PASSPHRASE,
  create() {
    return this.get("");
  },
  get() {
    const p = process.env.GM_KEYSTORE_PASSPHRASE;
    if (!p) throw envError("GM_KEYSTORE_PASSPHRASE is not set", "set it, or use --plain for a testnet-only wallet");
    return p;
  },
  remove() {},
};

/** The store that holds an existing wallet's passphrase: decided by the wallet record, never by today's environment. */
export function secretsFor(w: { keychainAccount?: string }): Secrets {
  return w.keychainAccount ? macos : fromEnv;
}

/** The store a new wallet's passphrase goes into. */
export function secrets(): Secrets {
  if (process.env.GM_KEYSTORE_PASSPHRASE) return fromEnv;
  if (macos.available()) return macos;
  throw envError(
    "no secret store: macOS Keychain is unavailable and GM_KEYSTORE_PASSPHRASE is not set",
    "set GM_KEYSTORE_PASSPHRASE, or create a testnet-only wallet with --plain",
  );
}

/**
 * Small named secrets (API keys) in the macOS Keychain under service "gasmoney".
 * Values are base64url-encoded so they survive `security -i` quoting (PEM keys have newlines).
 */
export const keychainItems = {
  available: () => macos.available(),
  set(account: string, value: string): void {
    const enc = Buffer.from(value, "utf8").toString("base64url");
    const r = spawnSync("/usr/bin/security", ["-i"], {
      input: `add-generic-password -U -s ${SERVICE} -a "${account}" -l "gasmoney ${account}" -w "${enc}"\n`,
      encoding: "utf8",
    });
    if (r.status !== 0 || /error/i.test(r.stderr ?? "")) {
      throw envError(`could not save '${account}' to macOS Keychain: ${(r.stderr || r.stdout || "").trim()}`);
    }
  },
  get(account: string): string | undefined {
    if (!macos.available()) return undefined;
    const r = spawnSync("/usr/bin/security", ["find-generic-password", "-s", SERVICE, "-a", account, "-w"], { encoding: "utf8" });
    if (r.status !== 0) return undefined;
    return Buffer.from(r.stdout.trimEnd(), "base64url").toString("utf8");
  },
  remove(account: string): boolean {
    if (!macos.available()) return false;
    return spawnSync("/usr/bin/security", ["delete-generic-password", "-s", SERVICE, "-a", account], { stdio: "ignore" }).status === 0;
  },
};
