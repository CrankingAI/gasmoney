import { readdirSync, readFileSync, writeFileSync, existsSync, chmodSync, linkSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { paths, ensureHome } from "../core/paths.ts";
import { loadConfig, saveConfig, type StoreKind } from "../core/config.ts";
import { envError, usageError } from "../core/errors.ts";
import { FAMILIES } from "../chains/registry.ts";
import type { Chain, FamilyId } from "../chains/types.ts";
import { encrypt, decrypt, type KeystoreV3 } from "./keystore.ts";
import { secrets, secretsFor } from "./keychain.ts";

/**
 * One wallet = one key for one chain family. An EVM wallet has the same address
 * on every EVM chain, so wallets are not per-chain.
 *
 * storage:
 *   keystore — encrypted V3 keystore; passphrase in macOS Keychain (or GM_KEYSTORE_PASSPHRASE)
 *   plain    — private key in the file, chmod 600. Testnet only: refused on mainnet chains.
 *   watch    — address only, no key (fund/view a wallet that lives elsewhere, e.g. MetaMask)
 */
export interface WalletRecord {
  name: string;
  id: string;
  family: FamilyId;
  address: string;
  storage: StoreKind | "watch";
  scope: "testnet" | "any";
  createdAt: string;
  privateKey?: string;
  keystore?: KeystoreV3;
  keychainAccount?: string;
}

const NAME_RE = /^[a-z0-9][a-z0-9_-]{0,39}$/;
const fileOf = (name: string) => join(paths.wallets, `${name}.json`);

export function listWallets(): WalletRecord[] {
  if (!existsSync(paths.wallets)) return [];
  return readdirSync(paths.wallets)
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(readFileSync(join(paths.wallets, f), "utf8")) as WalletRecord)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/**
 * Create the wallet file, never overwrite one. The content goes to a uniquely named temp file,
 * then link() publishes it under its final name, which fails atomically if the name is taken,
 * so concurrent `gm new` runs can't clobber each other's keys. Returns false on a name clash.
 */
function createFile(w: WalletRecord): boolean {
  ensureHome();
  const f = fileOf(w.name);
  const tmp = join(paths.wallets, `.${w.id}.tmp`);
  writeFileSync(tmp, JSON.stringify(w, null, 2) + "\n", { mode: 0o600, flag: "wx" });
  chmodSync(tmp, 0o600);
  try {
    linkSync(tmp, f);
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw e;
  } finally {
    unlinkSync(tmp);
  }
}

/** Save a new wallet under its name, or the next free <family>-<n> when the name was auto-picked. */
function publish(w: WalletRecord, autoName: boolean, onGiveUp?: () => void): WalletRecord {
  for (let tries = 0; tries < 50; tries++) {
    if (createFile(w)) return w;
    if (!autoName) break;
    w = { ...w, name: nextName(w.family) };
  }
  onGiveUp?.();
  throw usageError(`a wallet named '${w.name}' already exists`);
}

function nextName(family: FamilyId): string {
  const taken = new Set(listWallets().map((w) => w.name));
  for (let i = 1; ; i++) if (!taken.has(`${family}-${i}`)) return `${family}-${i}`;
}

/** Validate a user-chosen name, and fail early (before any key or Keychain work) if it's taken. */
function checkName(name: string): void {
  if (!NAME_RE.test(name)) throw usageError(`bad wallet name '${name}'`, "use 1-40 of a-z 0-9 - _, starting with a letter or digit");
  if (existsSync(fileOf(name))) throw usageError(`a wallet named '${name}' already exists`);
}

function setDefaultIfNone(w: WalletRecord): boolean {
  const cfg = loadConfig();
  if (cfg.defaultWallet?.[w.family]) return false;
  cfg.defaultWallet = { ...cfg.defaultWallet, [w.family]: w.name };
  saveConfig(cfg);
  return true;
}

export function createWallet(opts: { family: FamilyId; name?: string; store: StoreKind }): { wallet: WalletRecord; isDefault: boolean } {
  if (opts.name) checkName(opts.name);
  const name = opts.name ?? nextName(opts.family); // auto names are made unique atomically in publish()
  const fam = FAMILIES[opts.family];
  const key = fam.generate();
  const base = { name, id: randomUUID(), family: opts.family, address: key.address, createdAt: new Date().toISOString() };
  let w: WalletRecord;
  let undo: (() => void) | undefined;
  if (opts.store === "plain") {
    w = { ...base, storage: "plain", scope: "testnet", privateKey: key.secret };
  } else {
    const account = `wallet:${base.id}`;
    const store = secrets();
    const pass = store.create(account);
    undo = () => store.remove(account);
    w = {
      ...base,
      storage: "keystore",
      scope: "any",
      keystore: encrypt(key.secret, pass, opts.family === "evm" ? key.address : undefined),
      keychainAccount: store.kind === "macos-keychain" ? account : undefined,
    };
  }
  w = publish(w, !opts.name, undo);
  return { wallet: w, isDefault: setDefaultIfNone(w) };
}

export function watchWallet(opts: { family: FamilyId; address: string; name?: string }): { wallet: WalletRecord; isDefault: boolean } {
  const fam = FAMILIES[opts.family];
  if (!fam.isAddress(opts.address)) throw usageError(`'${opts.address}' is not a valid ${opts.family} address`);
  if (opts.name) checkName(opts.name);
  const name = opts.name ?? nextName(opts.family);
  const w = publish(
    {
      name,
      id: randomUUID(),
      family: opts.family,
      address: fam.normalizeAddress(opts.address),
      storage: "watch",
      scope: "any",
      createdAt: new Date().toISOString(),
    },
    !opts.name,
  );
  return { wallet: w, isDefault: setDefaultIfNone(w) };
}

export function setDefault(name: string): WalletRecord {
  const w = getWallet(name);
  const cfg = loadConfig();
  cfg.defaultWallet = { ...cfg.defaultWallet, [w.family]: w.name };
  saveConfig(cfg);
  return w;
}

export function getWallet(name: string): WalletRecord {
  const f = fileOf(name);
  if (!NAME_RE.test(name) || !existsSync(f)) {
    const names = listWallets().map((w) => w.name);
    throw usageError(`no wallet named '${name}'`, names.length ? `wallets: ${names.join(", ")}` : "create one with `gm new <chain>`");
  }
  return JSON.parse(readFileSync(f, "utf8")) as WalletRecord;
}

/**
 * Pick the wallet for a chain: --wallet may be a wallet name or a bare address
 * (an unsaved, watch-only target). Otherwise the family default.
 */
export function walletForChain(chain: Chain, selector?: string): WalletRecord {
  const fam = FAMILIES[chain.family];
  if (selector) {
    if (fam.isAddress(selector)) {
      const addr = fam.normalizeAddress(selector);
      return (
        listWallets().find((w) => w.family === chain.family && w.address === addr) ?? {
          name: "(address)",
          id: "",
          family: chain.family,
          address: addr,
          storage: "watch",
          scope: "any",
          createdAt: "",
        }
      );
    }
    const w = getWallet(selector);
    if (w.family !== chain.family) throw usageError(`wallet '${w.name}' is ${w.family}; ${chain.slug} needs a ${chain.family} wallet`);
    return w;
  }
  const def = loadConfig().defaultWallet?.[chain.family];
  if (def) return getWallet(def);
  const any = listWallets().find((w) => w.family === chain.family);
  if (any) return any;
  throw envError(`no ${chain.family} wallet yet`, `create one: gm new ${chain.slug}   (or watch one: gm watch ${chain.slug} <address>)`);
}

/** Decrypt / read the private key. Only `export` and `doctor` call this. */
export function revealSecret(w: WalletRecord): string {
  if (w.storage === "plain") return w.privateKey!;
  if (w.storage === "watch") throw usageError(`wallet '${w.name}' is watch-only; gasmoney has no key for it`);
  const pass = secretsFor(w).get(w.keychainAccount ?? "");
  return decrypt(w.keystore!, pass);
}

/** Prove a stored key decrypts and still derives the recorded address. */
export function verifyKey(w: WalletRecord): void {
  const secret = revealSecret(w);
  const derived = FAMILIES[w.family].addressOf(secret);
  if (derived !== w.address) throw envError(`wallet '${w.name}': key derives ${derived}, file says ${w.address}`, "the wallet file was edited or corrupted");
}
