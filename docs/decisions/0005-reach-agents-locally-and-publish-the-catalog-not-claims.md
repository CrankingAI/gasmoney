---
status: accepted
date: 2026-12-01
decision-makers: Bill Wilder
---

# Reach agents through a local MCP server, and publish the catalog, not a claiming service

## Context and Problem Statement

gasmoney has three things worth exposing beyond the terminal: the faucet catalog (public,
keyless), wallet custody and the throttle ledger (local, personal), and the claim itself
(a human's CAPTCHA, or the claimer's own API key). Agents, CI jobs and people without the
CLI all want testnet funds. Which surfaces should exist, and in what order?

## Considered Options

- A local stdio MCP server (`gm mcp`) plus an agent skill and a Claude Code plugin
- A hosted claim API (gasmoney.dev/api) that funds any address
- A static, keyless website built from the catalog, with a browser-side balance watcher
- WebMCP tools on that website
- A GitHub Action that claims with the user's own CDP key

## Decision Outcome

Chosen, in this order: **npm package → skill + local MCP server → static website →
GitHub Action → daily faucet health check**. No hosted claim API; WebMCP later.

- The MCP server shells out to `gm --json`, so the CLI stays the only implementation. Keys
  never cross it: no export tool, `create_wallet` returns the address, API keys are set with
  `gm apikey`. `fund` returns immediately and `wait_for_balance` waits, so no tool call
  outlives a client timeout.
- The website is static and keyless, hosted on Azure App Service Builder (preview: West US 2,
  no custom domains yet, so it runs on the service-provided URL). It publishes
  `catalog.json` and `llms.txt` for agents.
- The Action uses the caller's CDP key from secrets, API-only.
- A scheduled workflow probes every faucet page and proposes `data/faucet-health.json`
  updates, because the catalog is the part most likely to go stale.

### Consequences

- Good, because nothing new holds anyone's keys, and nothing we run can be drained by
  strangers or used to get past another faucet's CAPTCHA.
- Good, because each surface reuses the catalog and the CLI rather than reimplementing them.
- Bad, because people without Node or a CDP key still need the CLI or a browser faucet;
  a hosted service would have been easier for them.
- Bad, because App Service Builder is a preview (no SLA, no custom domain, no unattended
  CLI login), so deploys are manual (`builder app deploy`) or by GitHub push once the
  Builder GitHub App is installed on the repo.
- WebMCP is a draft; read-only tools on the site (look up faucets, read a balance) are an
  hour's work once browsers ship it.
