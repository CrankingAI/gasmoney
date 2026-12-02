---
status: accepted
date: 2026-12-01
decision-makers: Bill Wilder
---

# Encrypted V3 keystore + OS keychain by default; plain-text keys allowed on testnets only

## Context and Problem Statement

`gm new` creates private keys. Testnet keys are worth nothing, and getting them
into `.env` files with no friction matters. The tool is meant to grow beyond
testnets, though, and a habit of plaintext keys would carry over to real money.

## Considered Options

- Encrypted keystore file, with its passphrase in the OS keychain
- Raw key in the macOS Keychain only
- Plain-text file, chmod 600

## Decision Outcome

Chosen option: **encrypted keystore by default, plain text as an opt-in for testnets**.

- **`keystore`** (default): a Web3 Secret Storage V3 file (scrypt n=2^18,
  aes-128-ctr, keccak MAC). It is the format geth, Foundry and MetaMask read,
  and it passes the spec's own test vector. A random 32-byte passphrase per
  wallet lives in the macOS Keychain (service `gasmoney`). It is written via
  `security -i` over stdin so it never appears on the command line. Elsewhere,
  `GM_KEYSTORE_PASSPHRASE` supplies it.
- **`plain`** (`--plain`, `GM_STORE=plain`, or `"store": "plain"` in config):
  the key sits in the wallet file, with no prompts and no Keychain. The wallet
  is marked `scope: testnet`. gasmoney refuses to create a plain wallet for a
  mainnet chain, and never funds mainnets at all. Reading a plain wallet's
  mainnet balance is allowed, since the EVM address is the same on every chain.
- **`watch`**: an address with no key, for funding and viewing a wallet that
  lives elsewhere.

Files are 0600 in a 0700 directory (`~/.gasmoney/wallets/`). Only `gm export`
and `gm doctor` ever decrypt.

### Threat model

The keystore protects keys **at rest**: in backups, synced folders, a copied
`~/.gasmoney`, or a file pasted into a ticket. It does **not** protect against
code running as you. The Keychain item is created by `/usr/bin/security`,
which is on its own access list, so any process running as you can read the
passphrase without a prompt. That's the same reach any process already has to
your other dev credentials. `gm export` asks for `--yes` only when printing a
keystore key to a terminal, so that `PRIVATE_KEY=$(gm export dev)` works in
scripts. If gasmoney ever holds real value, revisit this: restrict the item's
ACL to the `gm` binary, or require Touch ID.

### Consequences

- Good, because the secure default costs nothing on a Mac, and plaintext stays
  available where the user asked for it.
- Good, because the keystores are portable to other tools.
- Bad, because a keystore made on one Mac needs its Keychain entry. Moving it
  means `gm export` on the old machine, or setting `GM_KEYSTORE_PASSPHRASE`.
- A Solana keystore uses the same envelope with a UTF-8 base58 payload, flagged
  `x-gasmoney.encoding`. That is not a cross-tool standard.
