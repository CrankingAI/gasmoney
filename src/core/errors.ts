/**
 * Exit codes are a published contract (docs/cli-tools.md). Scripts branch on
 * them, so never reuse a code for a different meaning.
 */
export const Exit = {
  ok: 0,
  /** The operation ran and did not succeed: a faucet refused, funds never arrived. */
  failed: 1,
  /** The command line is wrong. The caller fixes it. */
  usage: 2,
  /** The environment is wrong: no wallet, no keychain, bad config. The operator fixes it. */
  environment: 3,
  /** A network endpoint could not be reached. Retrying may help. */
  network: 4,
} as const;

export type ExitCode = (typeof Exit)[keyof typeof Exit];

export class GmError extends Error {
  readonly code: ExitCode;
  readonly hint: string | undefined;
  /** Extra fields for the --json problem object (e.g. the fund session, or a wallet that was created). */
  data: Record<string, unknown> | undefined;
  constructor(code: ExitCode, message: string, hint?: string, data?: Record<string, unknown>) {
    super(message);
    this.code = code;
    this.hint = hint;
    this.data = data;
  }
}

export const usageError = (msg: string, hint?: string) => new GmError(Exit.usage, msg, hint);
export const envError = (msg: string, hint?: string) => new GmError(Exit.environment, msg, hint);
export const netError = (msg: string, hint?: string) => new GmError(Exit.network, msg, hint);
export const failed = (msg: string, hint?: string, data?: Record<string, unknown>) => new GmError(Exit.failed, msg, hint, data);

/** Hide credentials that RPC providers embed in URLs (query strings, long path tokens). */
export function safeUrl(u: string): string {
  try {
    const url = new URL(u);
    const path = url.pathname.replace(/[A-Za-z0-9_-]{20,}/g, "…");
    return `${url.protocol}//${url.host}${path}${url.search ? "?…" : ""}`;
  } catch {
    return "(unparseable URL)";
  }
}

/** Replace every occurrence of `url` in a message with its safe form. */
export const scrub = (text: string, url: string) => (url ? text.split(url).join(safeUrl(url)) : text);

/** Flatten a provider's error to one line without truncating it (the cause is often at the end). */
export function oneLine(err: unknown): string {
  const text = err instanceof Error ? (err.message || String(err)) : String(err);
  return text.replace(/\s+/g, " ").trim();
}

/** viem / fetch failures that mean "could not reach", as opposed to "answered and refused". */
export function isNetworkFailure(err: unknown): boolean {
  const s = oneLine(err);
  return /fetch failed|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|ECONNRESET|timed out|TimeoutError|socket hang up|HttpRequestError/i.test(
    s,
  );
}
