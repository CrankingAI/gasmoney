---
status: proposed
date: 2026-12-01
decision-makers: Bill Wilder
---

# Remember faucet attempts and throttles in an append-only JSONL ledger

## Context and Problem Statement

Faucets rate-limit per address, per account or per IP, for anywhere from 2
hours to 24. Opening a faucet that will refuse wastes a CAPTCHA, so gasmoney
needs memory of what it tried, what worked, and what said no.

## Considered Options

- Append-only JSONL file, `~/.gasmoney/ledger.jsonl`
- SQLite through Node's built-in `node:sqlite`
- A shared store (a hosted KV, or a file in a synced folder) so a team or
  several machines see the same throttles

## Decision Outcome

Proposed option: **append-only JSONL**. There are three event types: `session`
(faucets opened, before/after balance, outcome, ERC-20 senders seen), `throttle`
(recorded by hand with `gm throttle`) and `clear`. Throttle state is derived on
read:

- an unexpired `throttle` → throttled
- a funded session that opened only this faucet, within its cooldown →
  throttled; with several faucets open → "likely-claimed"
- the cooldown's scope decides whether a limit follows you to a new address
  (`account`, `ip`) or not (`address`)

### Consequences

- Good, because appends from concurrent `gm` runs don't corrupt each other,
  it's greppable, and a torn last line is skipped, not fatal.
- Good, because `node:sqlite` stays an easy migration if queries grow.
- Bad, because it's per-machine. IP- and account-scoped limits really are
  shared across machines, and a team-shared store is the open question to
  settle before this is accepted.
- The ledger records ERC-20 sender addresses per session. Over time that can
  teach gasmoney which faucet actually paid. That's not used yet.
