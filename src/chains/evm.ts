import { createPublicClient, http, erc20Abi, getAddress, isAddress, type PublicClient } from "viem";
import { generatePrivateKey, privateKeyToAddress } from "viem/accounts";
import type { Chain, Family, Token } from "./types.ts";

const clients = new Map<string, PublicClient>();

export function evmClient(rpc: string): PublicClient {
  let cl = clients.get(rpc);
  if (!cl) {
    cl = createPublicClient({ transport: http(rpc, { timeout: 15_000, retryCount: 1 }) });
    clients.set(rpc, cl);
  }
  return cl;
}

export const evm: Family = {
  id: "evm",
  generate() {
    const secret = generatePrivateKey();
    return { address: privateKeyToAddress(secret), secret };
  },
  addressOf(secret) {
    return privateKeyToAddress(secret as `0x${string}`);
  },
  isAddress: (s) => isAddress(s, { strict: false }),
  normalizeAddress: (s) => getAddress(s),
  async balance(_chain: Chain, token: Token, address: string, rpc: string) {
    const cl = evmClient(rpc);
    const owner = getAddress(address);
    if (!token.address) return cl.getBalance({ address: owner });
    return cl.readContract({
      address: getAddress(token.address),
      abi: erc20Abi,
      functionName: "balanceOf",
      args: [owner],
    });
  },
  async head(_chain, rpc) {
    return evmClient(rpc).getBlockNumber();
  },
};

/** ERC-20 transfers into `to` since `fromBlock`: who sent it, which tx. Used to learn faucet sender addresses. */
/**
 * Inbound ERC-20 transfers since `fromBlock`. Read in 200-block windows: public RPCs cap eth_getLogs
 * ranges (sepolia.base.org allows 200), and a long watch easily spans more. Gives up past 50 windows.
 */
export async function erc20Inbound(rpc: string, token: string, to: string, fromBlock: bigint) {
  const cl = evmClient(rpc);
  const head = await cl.getBlockNumber();
  const event = erc20Abi.find((x) => x.type === "event" && x.name === "Transfer")!;
  const out: { from: `0x${string}`; value: bigint; tx: `0x${string}` }[] = [];
  const WINDOW = 200n;
  let start = head - fromBlock > WINDOW * 50n ? head - WINDOW * 50n : fromBlock;
  for (; start <= head; start += WINDOW) {
    const end = start + WINDOW - 1n < head ? start + WINDOW - 1n : head;
    const logs = await cl.getLogs({ address: getAddress(token), event, args: { to: getAddress(to) }, fromBlock: start, toBlock: end });
    for (const l of logs) out.push({ from: l.args.from!, value: l.args.value!, tx: l.transactionHash });
  }
  return out;
}
