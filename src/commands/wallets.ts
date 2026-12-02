import { findChain, findToken, FAMILIES } from "../chains/registry.ts";
import type { FamilyId } from "../chains/types.ts";
import { loadConfig, resolveStore, type StoreKind } from "../core/config.ts";
import { c, emitJson, isJson, note, say, table } from "../core/output.ts";
import { usageError } from "../core/errors.ts";
import { createWallet, listWallets, setDefault, watchWallet, getWallet, revealSecret, type WalletRecord } from "../wallet/store.ts";

export const publicView = (w: WalletRecord, def?: boolean) => ({
  name: w.name,
  family: w.family,
  address: w.address,
  storage: w.storage,
  scope: w.scope,
  default: !!def,
  createdAt: w.createdAt,
});

export function cmdNew(chainArg: string, tokenArg: string | undefined, o: { name?: string; plain?: boolean; store?: StoreKind }) {
  const chain = findChain(chainArg);
  if (tokenArg) findToken(chain, tokenArg); // validate early, before writing anything
  const store = resolveStore(o.plain ? "plain" : o.store);
  if (store.value === "plain" && !chain.testnet) {
    throw usageError(`plain-text keys are testnet-only and ${chain.slug} is a mainnet`, "drop --plain to use an encrypted keystore");
  }
  const { wallet, isDefault } = createWallet({ family: chain.family, name: o.name, store: store.value });
  if (!isJson()) {
    say(`${c.green("✔")} created ${c.bold(wallet.name)} ${c.dim(`(${wallet.family}, ${storageLabel(wallet)})`)}`);
    say(`  address  ${c.cyan(wallet.address)}`);
    if (isDefault) say(c.dim(`  default ${wallet.family} wallet`));
  }
  return { chain, wallet, isDefault };
}

export function storageLabel(w: WalletRecord): string {
  if (w.storage === "keystore") return w.keychainAccount ? "keystore + Keychain" : "keystore + GM_KEYSTORE_PASSPHRASE";
  if (w.storage === "plain") return "plain text, testnet-only";
  return "watch-only";
}

export function cmdWatch(target: string, address: string, o: { name?: string }) {
  const family: FamilyId = target in FAMILIES ? (target as FamilyId) : findChain(target).family;
  const { wallet, isDefault } = watchWallet({ family, address, name: o.name });
  if (isJson()) return emitJson({ wallet: publicView(wallet, isDefault) });
  say(`${c.green("✔")} watching ${c.bold(wallet.name)} ${c.cyan(wallet.address)} ${c.dim(`(${family}${isDefault ? ", default" : ""})`)}`);
}

export function cmdWallets(o: { default?: string }) {
  if (o.default) {
    const w = setDefault(o.default);
    if (isJson()) return emitJson({ default: publicView(w, true) });
    return say(`${c.green("✔")} ${w.name} is now the default ${w.family} wallet`);
  }
  const defs = loadConfig().defaultWallet ?? {};
  const ws = listWallets();
  if (isJson()) return emitJson({ wallets: ws.map((w) => publicView(w, defs[w.family] === w.name)) });
  if (!ws.length) return say("no wallets yet. Create one: gm new base-sepolia");
  say(
    table(
      ws.map((w) => [(defs[w.family] === w.name ? c.green("★ ") : "  ") + w.name, w.family, w.address, storageLabel(w)]),
      ["  name", "family", "address", "storage"],
    ),
  );
}

export function cmdExport(name: string, o: { yes?: boolean }) {
  const w = getWallet(name);
  if (w.storage === "watch") throw usageError(`'${name}' is watch-only; gasmoney has no key for it`);
  if (w.storage === "keystore" && !o.yes && process.stdout.isTTY) {
    throw usageError(`'${name}' is an encrypted wallet; printing its private key needs --yes`, `gm export ${name} --yes`);
  }
  const secret = revealSecret(w);
  if (isJson()) return emitJson({ name: w.name, family: w.family, address: w.address, privateKey: secret });
  if (process.stdout.isTTY) note(c.yellow(`⚠ private key for ${w.name} (${w.address}); anyone with it controls the wallet`));
  process.stdout.write(secret + "\n");
}
