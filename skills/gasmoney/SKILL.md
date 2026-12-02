---
name: gasmoney
description: Get testnet tokens (gas ETH, SOL, test USDC/EURC) into a local wallet with the gasmoney CLI (`gm`) or its MCP tools — create a testnet wallet, fund it from faucets (by API, or browser faucets where a human solves the CAPTCHA), wait for the funds, check balances, and remember faucet rate limits. Use when a task needs testnet funds, a funded test wallet, "faucet", "gas money", base-sepolia/sepolia/solana-devnet balances, or test USDC.
---

# gasmoney

`gm` (also `gasmoney`) creates testnet wallets, funds them from faucets, and watches the balance. Keys stay on this machine.

## Choose the interface

- If the `gasmoney` MCP tools are present (`create_wallet`, `fund`, `wait_for_balance`, …), use them.
- Otherwise run the CLI with `--json`: `gm --json <command>` prints exactly one JSON object on stdout; progress goes to stderr.
- Not installed? `npx -y gasmoney --json <command>` works without a global install (Node 22.18+).

## Flow

1. **Pick a chain and token.** `gm --json chains` lists curated testnets (slug, family, tokens). `gm --json faucets <chain> [token]` lists faucets easiest-first with what each requires.
2. **Get a wallet.** `gm --json wallets` shows existing ones (★ default per family). To make one: `gm --json new <chain> [--name <name>]`. Add `--plain` (testnet-only plain-text key) on machines without a macOS Keychain. To use an address the person already has: `gm --json watch <chain|evm|solana> <address>`.
3. **Fund it.**
   - API, no human: `gm --json fund <chain> <token> --api-only [--claims n]`. Works when the person stored a Coinbase CDP key (`gm apikey cdp`, which they run themselves) and the chain is base-sepolia, ethereum-sepolia, ethereum-hoodi or solana-devnet. It claims and waits until the funds land.
   - Browser faucets: `gm --json fund <chain> [token] --no-wait` opens the faucet pages and copies the address to the clipboard, then returns. A **human** must solve each CAPTCHA or sign-in: tell the person exactly which pages opened and that the address is on their clipboard. Use `--no-open` to get the links instead of opening them.
4. **Wait for it.** `gm --json balance <chain> <token>` and compare with the `before` value `fund` returned; poll every ~10s. (MCP: `wait_for_balance`, which polls for you and can be called again to keep waiting.)
5. **Rate-limited?** If a faucet says the person already claimed, record it so the next `fund` skips it: `gm --json throttle <faucet> --for 24h --note "<what it said>"`.

## Rules

- **Never print, request or relay private keys or API secrets.** Don't run `gm export` or `gm apikey` yourself. If the person needs a key in a `.env` file, tell them to run `gm export <wallet>` in their own terminal.
- Don't invent faucet results: a claim counts only when the balance rose.
- Funds are testnet-only and have no value; don't send them to mainnet addresses or treat a testnet balance as real money.
- Don't open more browser faucets than the person can handle at once (the default is 3).

## Exit codes and errors

`0` ok · `1` did not succeed (e.g. nothing arrived before the timeout) · `2` bad command line · `3` environment (no wallet, no Keychain, no API key) · `4` network.
On failure, `--json` still prints one object: `title` is the error and `detail` is the hint to follow.

## Useful commands

| Goal | Command |
| --- | --- |
| Balances across all curated testnets | `gm --json balance` |
| One chain | `gm --json balance base-sepolia` |
| Faucet API options | `gm --json faucets --upgrades` |
| Recent funding sessions | `gm --json history` |
| Diagnose setup | `gm --json doctor` |
