import { familyOf } from "../chains/registry.ts";
import type { Chain, Token } from "../chains/types.ts";
import { resolveRpc } from "./config.ts";
import { GmError, isNetworkFailure, netError, failed, oneLine, safeUrl, scrub } from "./errors.ts";

/** Read a balance, translating RPC failures into the exit-code contract (4 unreachable, 1 refused). */
export async function readBalance(chain: Chain, token: Token, address: string): Promise<bigint> {
  const rpc = resolveRpc(chain.slug, chain.rpc);
  try {
    return await familyOf(chain).balance(chain, token, address, rpc.value);
  } catch (e) {
    if (e instanceof GmError) throw e;
    const hint = `RPC ${safeUrl(rpc.value)} [${rpc.source}]; override with ${rpc.envKey}=<url>`;
    const msg = scrub(oneLine(e), rpc.value);
    if (isNetworkFailure(e)) throw netError(`${chain.slug}: RPC unreachable: ${msg}`, hint);
    throw failed(`${chain.slug}: balance read failed: ${msg}`, hint);
  }
}
