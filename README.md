# gasmoney

Get testnet gas money into your wallets, fast. `gm` creates wallets, opens
several faucets at once (you solve the CAPTCHAs), watches the balance until the
money lands, and remembers which faucets have throttled you.

```console
$ gm new base-sepolia usdc --fund --view
✔ created evm-1 (evm, keystore + Keychain)
  address  0x7eFb…49C9
USDC on base-sepolia → evm-1 0x7eFb…49C9
  balance now 0 USDC · address copied to clipboard
  1. Circle Faucet 20 USDC · captcha · 2h/address
  2. Coinbase CDP Faucet 1 USDC · login:coinbase · 24h/account
  +20 USDC arrived (0 → 20)
✔ USDC on base-sepolia: 0 → 20 (+20)
```

`gm -new base-sepolia usdc -fund -view` (single dashes) works too.

## Install

Needs Node 22.18+.

```bash
npm install && npm run build && npm link   # puts `gm` and `gasmoney` on PATH
gm doctor                                  # checks install → keys → RPC → a real balance read
```

## Commands

| Command | Does |
|---|---|
| `gm new <chain> [token] [--plain] [--fund] [--view]` | Create a wallet for the chain's family (one EVM wallet works on every EVM chain) |
| `gm fund <chain> [token]` | Open the best faucets, copy the address, watch for funds, show old → new |
| `gm balance [chain] [token]` (alias `view`) | One chain, or every non-zero balance across the curated testnets |
| `gm watch <chain\|family> <address>` | Track an address you already have, such as MetaMask's |
| `gm wallets [--default <name>]` | List wallets; ★ marks each family's default |
| `gm export <wallet>` | Print the private key, e.g. `PRIVATE_KEY=$(gm export evm-1)` |
| `gm chains [--all]` | 50+ curated chains; `--all` adds about 340 EVM testnets from viem |
| `gm faucets [chain] [token]` | Faucets, what they need, and throttle status for your wallet |
| `gm faucets --upgrades` | API alternatives to browser faucets and the credentials they need |
| `gm apikey cdp --file cdp_api_key.json` | Store a Coinbase CDP key in the Keychain; `fund` then claims from Coinbase with no browser |
| `gm throttle <faucet> [--for 24h] [--clear]` | Record that a faucet refused you, so `fund` skips it |
| `gm history` | Recent funding sessions |
| `gm doctor` | Diagnose, stopping at the first broken link |

Useful `fund` flags: `--max 2`, `--faucet circle,cdp`, `--timeout 20m` (default 10m),
`--force` (open throttled faucets anyway), `--no-open` (print links),
`--browser "Google Chrome"`, `--wallet <name|0xaddress>`, and with a CDP key:
`--claims 5`, `--api-only`, `--no-api`. Every command takes `--json`.

While `fund` watches: **`+`** adds 5 minutes, **Enter** says you're done, **q** stops.
When time runs out it waits 30 more seconds for a `+` before giving up.

Chains resolve by slug, alias, or chain id: `base-sepolia`, `basesep`, `84532`.
A typo gets suggestions.

## Keys

The default is an encrypted keystore (V3, the format geth, Foundry and MetaMask
read), with a random passphrase in the macOS Keychain. Off macOS, set
`GM_KEYSTORE_PASSPHRASE`. `--plain` stores the key as plain text with no
prompts, and is refused on mainnets. Everything lives in `~/.gasmoney`
(`GASMONEY_HOME`), with files at mode 600. See
[ADR-0002](docs/decisions/0002-encrypted-keystore-by-default-plain-text-for-testnet.md).

## How funding works

There are no faucet APIs to call without credentials, and no faucet reads the
address from its URL. With a CDP key (`gm apikey cdp`; create it in the CDP Portal with **every
permission at None**, which is all the faucet needs), `gm` first claims from
Coinbase by API: 1 USDC/EURC or 0.0001 ETH per claim, up to 10 USDC a day per
address, `--claims n` for several. For the rest, `gm` copies the address, opens up to 3 chain-specific
faucet pages at once (easiest first, throttled ones skipped), and polls the
balance. Each session goes into `~/.gasmoney/ledger.jsonl`, and cooldowns are
worked out from it. See [ADR-0003](docs/decisions/0003-browser-first-funding-with-an-api-upgrade-path.md)
and [ADR-0004](docs/decisions/0004-remember-throttles-in-an-append-only-local-ledger.md).

Faucet and token data, with sources and what's deprecated:
[docs/faucet-recon.md](docs/faucet-recon.md). Exit codes and `--json`:
[docs/cli-tools.md](docs/cli-tools.md).

## Develop

```bash
npm run dev -- balance base-sepolia   # runs src/ directly (Node strips types)
npm test                              # node:test, incl. the Web3 Secret Storage vector
npm run typecheck
```
