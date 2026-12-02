export type CooldownScope = "address" | "account" | "ip";

export interface Drip {
  /** Chain slug from the chain registry. */
  chain: string;
  /** Token symbol, upper-case, or "NATIVE" for the chain's gas token. */
  token: string;
  /** Human text, e.g. "10" or "0.05"; faucets change these often. */
  amount?: string;
}

export interface ApiUpgrade {
  /** What it is, e.g. "Coinbase CDP faucet API". */
  name: string;
  /** What you need: "CDP API key (CDP_API_KEY_ID + CDP_API_KEY_SECRET)". */
  auth: string;
  docs: string;
  /** Env vars that, once set, would let gasmoney call it (future). */
  env?: string[];
  notes?: string;
}

export interface Faucet {
  id: string;
  name: string;
  /** Page to open. May contain {address}, {chainId}, {chain}, {token}; only when the faucet really reads them. */
  url: string;
  /** Per-chain URL overrides when one faucet uses a different page per network. */
  urlByChain?: Record<string, string>;
  drips: Drip[];
  cooldown?: { hours: number; scope: CooldownScope };
  /** Short tags shown to the human: captcha, login:github, mainnet-balance:0.001 ETH, ... */
  requires: string[];
  /** 1 = paste address + captcha; 5 = sign-ups, mainnet balance, social. Lower opens first. */
  friction: number;
  api?: ApiUpgrade;
  notes?: string;
  /** Where the data came from and when it was checked. */
  source?: string;
  checked?: string;
}
