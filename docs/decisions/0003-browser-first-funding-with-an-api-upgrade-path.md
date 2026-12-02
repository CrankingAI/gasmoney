---
status: accepted
date: 2026-12-01
decision-makers: Bill Wilder
---

# Fund through browser faucets a human finishes, several at once; APIs are the upgrade path

## Context and Problem Statement

Almost every testnet faucet sits behind a CAPTCHA, a login, a mainnet-balance
check or a connected wallet. Programmatic faucets exist (Coinbase CDP, Circle,
Celo, Chainstack), but each needs credentials, and some need more (Circle wants
a mainnet-upgraded account). How should `gm fund` get money in?

## Considered Options

- Browser faucets only
- CDP API first, browser as the fallback
- Wait for recon, then decide

## Decision Outcome

Chosen option: **browser first, with the API options visible**.

`gm fund <chain> [token]`:

1. ranks the faucets that drip that token on that chain. Ready ones come first,
   then the lowest friction (captcha < PoW < login < mainnet balance <
   wallet-connect).
2. copies the address to the clipboard. Recon found no faucet that reads the
   address from the URL.
3. opens up to 3 faucet pages at once (`--max`), on the chain-specific page
   where one exists.
4. polls the balance with a spinner. With one faucet open, it stops at the
   first arrival. With several, it keeps collecting until Enter, two quiet
   minutes, or `--timeout`.
5. prints the old balance, the new balance and the difference, and records the
   session in the ledger (ADR-0004).

Each faucet records its API alternative, if any, and `gm faucets --upgrades`
lists them with the credentials they need.

Update 2026-12-01: the first upgrade is built. With a CDP key stored by
`gm apikey cdp` (macOS Keychain) or set as `CDP_API_KEY_ID`/`CDP_API_KEY_SECRET`,
`fund` claims from the CDP faucet API before opening browsers, and stops
opening the CDP page. `--claims n`, `--api-only` and `--no-api` control it.
The JWT is built with `node:crypto` rather than `@coinbase/cdp-sdk`, to avoid
a large dependency for one signed POST. Only a recorded 429 or
`gm throttle cdp` pauses it, since CDP allows several claims a day. Verified
live on 2026-12-01: a key with every portal permission at None (no
"Export" either) is accepted, and a base-sepolia USDC claim landed in seconds.

### Consequences

- Good, because it works today with no accounts or keys, and opening several
  faucets at once is what makes it faster than doing it by hand.
- Good, because the faucet catalog (`src/faucets/catalog.ts`) is data. Faucets
  come and go monthly; updating one is a small diff.
- Bad, because a human has to be at the keyboard. `--no-open` prints the links
  for a remote session.
- "wallet-connect" faucets pay the wallet in the browser. They rank last and
  only help after `gm export` and an import into that wallet.
