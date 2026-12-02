---
status: accepted
date: 2026-12-01
decision-makers: Bill Wilder
---

# TypeScript + viem, with viem's chain list as the base registry under a curated layer

## Context and Problem Statement

gasmoney has to read balances and make keys on as many testnets as possible,
starting with EVM chains and growing to other chain families. Which language
and libraries should it use, and where does chain data come from?

## Considered Options

- TypeScript on Node with viem
- Python with web3.py, installed with uv
- .NET 10 with Nethereum, run with `dnx`

## Decision Outcome

Chosen option: **TypeScript on Node 22.18+ with viem**. viem has the most current
EVM support and ships definitions for about 340 EVM testnets. Node's own crypto
handles Ed25519 for Solana, so no Solana SDK is needed to read balances or make
keys.

Chain data is layered:

1. Every testnet in `viem/chains` is resolvable with no extra work. Wallets and
   native balances work on all of them.
2. `src/chains/curated.ts` adds what viem doesn't know: canonical slugs and
   aliases, issuer-sourced token addresses (Circle USDC/EURC), RPCs that were
   checked to answer, deprecation flags, and chains viem lacks or has wrong
   (for example, viem lists Sonic Testnet's chain ID as 64165; the live chain is 14601).
3. Non-EVM families (Solana today) are curated only, behind the `Family`
   interface in `src/chains/types.ts`.

### Consequences

- Good, because `gm chains --all` covers far more chains than we could maintain
  by hand, and new viem releases add chains for free.
- Good, because a new family (Sui, Aptos, Stellar, Bitcoin…) is one `Family`
  implementation plus curated entries.
- Bad, because viem's data can be stale. Curated entries override it, and a
  live check of every curated RPC and token (`gm balance --all`) belongs in
  each data refresh.
- Node ≥ 22.18 runs the TypeScript sources directly (`npm run dev`), and `tsc`
  builds `dist/` for npm.
