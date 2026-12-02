# The `gm` CLI contract

gasmoney ships a CLI (`gm`, also installed as `gasmoney`) that runs on machines
with none of this repo's context. These rules follow the DevPartners
`docs/cli-tools.md` convention.

## `gm doctor`

`gm doctor [--chain <chain>] [--wallet <name>]` checks, in order:

install → home dir → config → secret store → wallet key → RPC → balance → browser opener → clipboard → faucets

It **stops at the first failure**, so the last line is the thing to fix. It
prints where each resolved setting came from (`[env]`, `[config]`, `[default]`).
It proves the key with a real decrypt and an address match, and it ends on real
calls (block height, then each token balance) with their latency. It is
read-only and never prints a secret.

## Exit codes

These are a published contract. Scripts branch on them.

| Code | Meaning | Who fixes it |
|---:|---|---|
| 0 | succeeded | — |
| 1 | ran and did not succeed: no funds arrived, every faucet throttled, an RPC answered with an error | retry later / another faucet |
| 2 | the command line is wrong: unknown chain or token, bad flag, mainnet where only testnets are allowed | the caller |
| 3 | the environment is wrong: no wallet, no Keychain or passphrase, bad config; `doctor` found a problem | the operator |
| 4 | an RPC could not be reached: DNS, TLS, timeout | nobody; retry or set `GM_RPC_<CHAIN>` |

## `--json`

With `--json`, stdout carries **exactly one JSON object**, success or failure.
A failure is a problem object shaped like RFC 9457:
`{ "type": "about:blank", "title": …, "detail": <hint>, "status": 0, "exitCode": n }`.
Progress (spinners) goes to stderr and is suppressed in `--json` mode.

## Settings and where they come from

| Setting | Flag | Env | Config key | Default |
|---|---|---|---|---|
| home dir | — | `GASMONEY_HOME` | — | `~/.gasmoney` |
| RPC for a chain | — | `GM_RPC_<SLUG>` (e.g. `GM_RPC_BASE_SEPOLIA`) | `rpc.<slug>` | curated / viem default |
| key storage for `new` | `--plain`, `--store` | `GM_STORE` | `store` | `keystore` |
| faucets opened at once | `--max` | `GM_MAX_FAUCETS` | `maxFaucets` | 3 |
| browser | `--browser` | `GM_BROWSER` | `browser` | system default |
| keystore passphrase (non-macOS) | — | `GM_KEYSTORE_PASSPHRASE` | — | macOS Keychain |
| Coinbase CDP API key | `gm apikey cdp` | `CDP_API_KEY_ID` + `CDP_API_KEY_SECRET` | — (Keychain, never config.json) | none: browser only |
