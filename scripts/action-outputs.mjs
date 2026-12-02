// Turns `gm --json fund` output into GitHub Action outputs, a job summary and annotations.
// Usage: GM_OUT="<json>" node action-outputs.mjs <exit code>
import { appendFileSync } from "node:fs";

const code = Number(process.argv[2] ?? 1);
/** One line, no workflow-command injection: CR/LF and "::" can't reach the runner's log parser. */
const clean = (v) => String(v ?? "").replace(/[\r\n]+/g, " ").replaceAll("::", ": :");
/** Accept only what a tx hash/signature or a decimal amount looks like. */
const TX = /^(0x[0-9a-fA-F]{64}|[1-9A-HJ-NP-Za-km-z]{43,90})$/;
const NUM = /^-?\d+(\.\d+)?$/;
const raw = process.env.GM_OUT ?? "";
let r;
try {
  r = JSON.parse(raw);
} catch {
  console.log(`::error::gasmoney printed no JSON (exit ${code})`);
  if (raw) console.log(clean(raw));
  process.exit(0);
}

const out = (k, v) => process.env.GITHUB_OUTPUT && appendFileSync(process.env.GITHUB_OUTPUT, `${k}=${String(v ?? "").replace(/\s+/g, " ")}\n`);
const summary = (s) => process.env.GITHUB_STEP_SUMMARY && appendFileSync(process.env.GITHUB_STEP_SUMMARY, s + "\n");

if (code !== 0) {
  const msg = clean(r.title ?? "gasmoney failed");
  const detail = clean(r.detail);
  console.log(`::error title=gasmoney::${msg}${detail ? ` (${detail})` : ""}`);
  summary(`### gasmoney: ${msg}\n${detail ? `\n${detail}\n` : ""}`);
  process.exit(0);
}

const tx = (r.api ?? []).filter((a) => a.ok && TX.test(String(a.tx))).map((a) => a.tx);
for (const a of r.api ?? []) if (!a.ok) console.log(`::warning title=gasmoney::${clean(a.faucet)}: ${clean(a.error ?? "claim failed")}`);
const num = (v) => (NUM.test(String(v)) ? String(v) : "");
out("tx", tx.join(" "));
out("amount", num(r.delta) || "0");
out("balance", num(r.after ?? r.before));
console.log(clean(`${r.token} on ${r.chain} for ${r.address}: ${r.before} → ${r.after ?? "?"} (+${r.delta ?? "0"}), ${r.outcome}`));
summary(
  [
    `### gasmoney: +${r.delta ?? "0"} ${r.token} on ${r.chain}`,
    "",
    `| address | before | after | claims |`,
    `|---|---|---|---|`,
    `| \`${r.address}\` | ${r.before} | ${r.after ?? "?"} | ${tx.map((t) => `\`${t}\``).join("<br>") || "–"} |`,
  ].join("\n"),
);
