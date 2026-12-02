# Faucet recon, 2026-12-01

This is the research behind `src/chains/curated.ts` and `src/faucets/catalog.ts`.
Faucets change monthly. Re-run the recon, then `gm balance --all`, before
trusting anything here that's more than a quarter old.

## What shaped the design

- **No faucet reads the wallet address from the URL.** We checked the page
  scripts of Circle, Alchemy, QuickNode, Chainlink, ethfaucet, thirdweb and the
  Superchain console. Several take the *chain* in the path (Alchemy, QuickNode,
  Chainlink, ethfaucet, Google, Celo) and Gnosis takes `?chain=chiado`. So
  `gm fund` copies the address to the clipboard and opens the chain-specific page.
- **Mainnet-balance gates are common.**
  - Alchemy: at least 0.001 ETH plus mainnet transaction history.
  - BNB: 0.002 BNB on BSC.
  - Chainstack: 0.08 ETH.
  - QuickNode: an unstated "small" balance.

  A fresh `gm new` wallet fails all of these, so they rank below
  captcha-only faucets.
- **Connected-wallet faucets** (Chainlink, Plume, Sonic, Mantle, Citrea) pay
  the wallet in the browser, not a pasted address.
- **Circle is the USDC workhorse:** 20 USDC per claim, every 2h per
  address+chain, reCAPTCHA only, across about 20 EVM chains plus Solana devnet.
- **CDP is the cleanest API** (`POST /platform/v2/evm/faucet`), but its drips
  are tiny: 0.0001 ETH and 1 USDC per call, capped at 0.1 ETH and 10 USDC per
  24h, per user and per address.

## Token addresses

Copied from the raw Markdown of Circle's
[USDC](https://developers.circle.com/stablecoins/usdc-contract-addresses) and
[EURC](https://developers.circle.com/stablecoins/eurc-contract-addresses) pages.
Every EVM one was confirmed on-chain (`decimals()` = 6, `symbol()`), and
`gm balance --all` read all of them successfully.

Left out on purpose:
- **Hedera USDC** (HTS `0.0.429274`): `balanceOf` reverts for accounts that
  don't exist yet or haven't associated the token.
- **Sonic Blaze USDC:** the chain was sunset on 2026-05-01.

## Chain status

| Chain | Status |
|---|---|
| Ethereum Holesky | sunset Sep 2025 (flagged deprecated) |
| Celo Alfajores | retired 2025-09-30; use celo-sepolia |
| Blast Sepolia | Blast wound down Oct 2026 |
| Sonic Blaze | sunset 2026-05-01; use sonic-testnet (14601; viem says 64165, which is wrong) |
| Scroll Sepolia | every public RPC failing (526); faucets dropping it |
| zkSync Sepolia | deprecation announced, no date |
| Ethereum Sepolia | was due to end 2026-09-30, still live after the Glamsterdam upgrade; successor planned |
| Lisk Sepolia, Lens testnet | RPCs from viem unreachable; dropped from the curated list (still in `--all`) |
| Solana devnet | `requestAirdrop` returns HTTP 410 on the public RPC; faucets are web-only |

## Faucets left out

- **Down or paused:**
  - Triangle (503)
  - Bware Labs (530)
  - LearnWeb3 (connection fails)
  - L2Faucet (paused)
  - Infura's old faucet (redirects)
- **Not a browser page:** Scroll's Telegram bot, TON's `@testgiver_ton_bot`.
- **Doesn't fund what you'd expect:** the Hyperliquid drip pays mock USDC on
  HyperCore, not HYPE on HyperEVM, and only to addresses with a Hyperliquid
  mainnet deposit.
- **Thin evidence:** thirdweb (needs an account and maybe a paid plan),
  ETHGlobal (login, 403 to automated fetches), devnetfaucet.org (no details).

## API upgrade paths

`gm faucets --upgrades` prints these.

| API | Auth | Notes |
|---|---|---|
| Coinbase CDP `POST /platform/v2/{evm,solana}/faucet` | CDP API key id + secret | base-sepolia, ethereum-sepolia (ETH/USDC/EURC/cbBTC), ethereum-hoodi (ETH), solana-devnet (SOL/USDC/CBTUSD); `@coinbase/cdp-sdk` |
| Circle `POST /v1/faucet/drips` | Circle API key; docs say the account must be upgraded to mainnet | 11 chains |
| Celo `POST faucet.celo.org/api/faucet` | GitHub-linked key skips the captcha | |
| Chainstack faucet API | API key + 0.08 ETH on mainnet | |
| Sei, MegaETH, Plume | still need a captcha token | not really an upgrade |

## Families not supported yet

These are the next candidates. Each needs a `Family` in `src/chains/`.

| Family | Testnet | Faucet | Read balances via | Note |
|---|---|---|---|---|
| Stellar | testnet | Friendbot `GET https://friendbot.stellar.org/?addr=G…` (10,000 XLM, no auth) | Horizon `https://horizon-testnet.stellar.org/accounts/{G…}` | **The easiest full automation of all**; USDC needs a trustline |
| Sui | testnet | faucet.sui.io; API v3 needs argon2 proof of work | GraphQL `https://graphql.testnet.sui.io/graphql` (JSON-RPC is gone) | Circle USDC `0xa1ec…::usdc::USDC` |
| Aptos | testnet | aptos.dev faucet: Google login, even through the API; devnet's `/fund` is open | `https://api.testnet.aptoslabs.com/v1` | Circle USDC FA `0x6909…2832` |
| Bitcoin | testnet4 / signet | mempool.space/testnet4/faucet (GitHub-linked account), coinfaucet.eu | mempool.space `/api/address/{addr}` | |
| NEAR | testnet | near-faucet.io; Circle for USDC | `https://rpc.testnet.fastnear.com` | needs an account ID, not just a key |
| TON | testnet | Telegram bot (2/h) | toncenter testnet | testnet TON is now called "GRAM" |
| Tron | Nile / Shasta | nileex.io (reCAPTCHA, 24h, also USDT/USDC) | `https://nile.trongrid.io` | |

## Sources

- **Circle:** [faucet](https://faucet.circle.com/), [drips API](https://developers.circle.com/api-reference/wallets/programmable-wallets/request-testnet-tokens)
- **Coinbase CDP:** [faucets](https://docs.cdp.coinbase.com/faucets/introduction/welcome), [EVM faucet API](https://docs.cdp.coinbase.com/api-reference/v2/rest-api/faucets/request-funds-on-evm-test-networks)
- **Multi-chain faucets:** [Alchemy](https://www.alchemy.com/docs/faucets), [QuickNode](https://faucet.quicknode.com/drip), [Chainlink](https://faucets.chain.link/)
- **Chain docs:** [ethereum.org networks](https://ethereum.org/developers/docs/networks/), [Base faucets](https://docs.base.org/base-chain/tools/network-faucets), [Optimism faucets](https://docs.optimism.io/app-developers/tools/faucets)
- **Chain-run faucets:** [Celo faucet source](https://github.com/celo-org/faucet), [Sei faucet](https://docs.sei.io/learn/faucet), [BNB faucet](https://docs.bnbchain.org/bnb-smart-chain/developers/faucet/), [MegaETH faucet](https://docs.megaeth.com/user-guide/faucet)
- **Solana:** [requestAirdrop](https://solana.com/docs/rpc/http/requestairdrop), [faucet](https://faucet.solana.com)
- **Other chains:** [Sui coins](https://docs.sui.io/guides/developer/getting-started/get-coins), [Aptos faucet API](https://aptos.dev/build/apis/faucet-api), [Stellar create account](https://developers.stellar.org/docs/build/guides/basics/create-account)
- **Deprecations:** [Holesky shutdown](https://blog.ethereum.org/2025/09/01/holesky-shutdown-announcement)
