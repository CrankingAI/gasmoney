/**
 * Accept the single-dash style people type from memory: `gm -new base-sepolia usdc -fund -view`
 * becomes `gm new base-sepolia usdc --fund --view`. Short flags like -h and -w are left alone.
 */
const SUBCOMMANDS = ["new", "fund", "balance", "view", "watch", "wallets", "export", "chains", "faucets", "throttle", "history", "doctor", "apikey", "mcp"];
export function normalizeArgv(argv: string[]): string[] {
  const out = [...argv];
  const first = out.findIndex((a) => !a.startsWith("-") || SUBCOMMANDS.includes(a.replace(/^-+/, "")));
  if (first >= 0 && SUBCOMMANDS.includes(out[first]!.replace(/^-+/, ""))) out[first] = out[first]!.replace(/^-+/, "");
  return out.map((a, i) => (i !== first && /^-[a-z][a-z-]{2,}(=.*)?$/.test(a) ? "-" + a : a));
}

