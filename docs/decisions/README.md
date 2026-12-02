# Decisions

Architecture decision records for gasmoney: one file per decision, in
[MADR 4.0](https://adr.github.io/madr/) Bare Minimal format (the DevPartners
`devp-decision-records` convention). Read the record before changing what it
covers. When a decision changes, change its record in place; git history keeps
the earlier wording.

| ADR | Decision | Status |
|---|---|---|
| [0001](0001-typescript-viem-and-viems-chain-list.md) | TypeScript + viem, with viem's chain list as the base registry under a curated layer | accepted |
| [0002](0002-encrypted-keystore-by-default-plain-text-for-testnet.md) | Encrypted V3 keystore + OS keychain by default; plain-text keys allowed on testnets only | accepted |
| [0003](0003-browser-first-funding-with-an-api-upgrade-path.md) | Fund through browser faucets a human finishes, several at once; APIs are the upgrade path | accepted |
| [0004](0004-remember-throttles-in-an-append-only-local-ledger.md) | Remember faucet attempts and throttles in an append-only JSONL ledger | proposed |
| [0005](0005-reach-agents-locally-and-publish-the-catalog-not-claims.md) | Reach agents through a local MCP server; publish the catalog as a static site, not a claiming service | accepted |
