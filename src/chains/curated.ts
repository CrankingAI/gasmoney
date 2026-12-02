import type { Token } from "./types.ts";

/**
 * Hand-checked chain data layered over viem's chain list.
 *
 * Token addresses are load-bearing: a wrong USDC address reads as a zero
 * balance forever. Every address comes from the issuer's own docs, copied from
 * the raw page, and EVM ones were confirmed on-chain (decimals + symbol):
 *   Circle USDC: https://developers.circle.com/stablecoins/usdc-contract-addresses
 *   Circle EURC: https://developers.circle.com/stablecoins/eurc-contract-addresses
 * RPCs below answered eth_chainId with the right id. Checked 2026-12-01; see docs/faucet-recon.md.
 * `test/registry.test.ts` checks EVM checksums and slug uniqueness.
 */
export interface CuratedChain {
  slug: string;
  /** Export name in viem/chains to inherit chainId, RPC, explorer and native token from. */
  viem?: string;
  family?: "evm" | "solana";
  name?: string;
  chainId?: number;
  rpc?: string;
  explorer?: string;
  native?: Token;
  testnet?: boolean;
  aliases?: string[];
  tokens?: Token[];
  deprecated?: string;
}

const usdc = (address: string, decimals = 6): Token => ({ symbol: "USDC", decimals, address, issuer: "Circle" });
const eurc = (address: string, decimals = 6): Token => ({ symbol: "EURC", decimals, address, issuer: "Circle" });
const eth: Token = { symbol: "ETH", decimals: 18 };

export const CURATED: CuratedChain[] = [
  // ── Ethereum L1 testnets ───────────────────────────────────────────────
  {
    slug: "ethereum-sepolia",
    viem: "sepolia",
    name: "Ethereum Sepolia",
    rpc: "https://ethereum-sepolia-rpc.publicnode.com",
    aliases: ["sepolia", "eth-sepolia", "sep"],
    tokens: [usdc("0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238"), eurc("0x08210F9170F89Ab7658F0B5E3fF39b0E03C594D4")],
  },
  {
    slug: "ethereum-hoodi",
    viem: "hoodi",
    name: "Ethereum Hoodi",
    rpc: "https://ethereum-hoodi-rpc.publicnode.com",
    aliases: ["hoodi", "eth-hoodi"],
  },
  {
    slug: "ethereum-holesky",
    viem: "holesky",
    name: "Ethereum Holesky",
    aliases: ["holesky"],
    deprecated: "sunset Sep 2025; use ethereum-hoodi or ethereum-sepolia",
  },

  // ── Major L2 testnets ──────────────────────────────────────────────────
  {
    slug: "base-sepolia",
    viem: "baseSepolia",
    rpc: "https://sepolia.base.org",
    aliases: ["basesep", "base-testnet", "base-seporia"],
    tokens: [usdc("0x036CbD53842c5426634e7929541eC2318f3dCF7e"), eurc("0x808456652fdb597867f38412077A9182bf77359F")],
  },
  {
    slug: "arbitrum-sepolia",
    viem: "arbitrumSepolia",
    rpc: "https://sepolia-rollup.arbitrum.io/rpc",
    aliases: ["arb-sepolia", "arbsep"],
    tokens: [usdc("0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d")],
  },
  {
    slug: "op-sepolia",
    viem: "optimismSepolia",
    name: "OP Sepolia",
    rpc: "https://sepolia.optimism.io",
    aliases: ["opsep"],
    tokens: [usdc("0x5fd84259d66Cd46123540766Be93DFE6D43130D7")],
  },
  {
    slug: "polygon-amoy",
    viem: "polygonAmoy",
    rpc: "https://polygon-amoy-bor-rpc.publicnode.com",
    aliases: ["amoy"],
    tokens: [usdc("0x41E94Eb019C0762f9Bfcf9Fb1E58725BfB0e7582")],
  },
  {
    slug: "avalanche-fuji",
    viem: "avalancheFuji",
    aliases: ["fuji", "avax-fuji"],
    tokens: [usdc("0x5425890298aed601595a70AB815c96711a31Bc65"), eurc("0x5E44db7996c682E92a960b65AC713a54AD815c6B")],
  },
  { slug: "linea-sepolia", viem: "lineaSepolia", tokens: [usdc("0xFEce4462D57bD51A6A552365A011b95f0E16d9B7")] },
  {
    slug: "zksync-sepolia",
    viem: "zksyncSepoliaTestnet",
    aliases: ["zksync-testnet", "zk-sync-sepolia-testnet"],
    tokens: [usdc("0xAe045DE5638162fa134807Cb558E15A3F5A7F853")],
  },
  {
    slug: "scroll-sepolia",
    viem: "scrollSepolia",
    deprecated: "public RPCs failing and faucets dropping it as of Dec 2026; set GM_RPC_SCROLL_SEPOLIA if you have one",
  },
  { slug: "unichain-sepolia", viem: "unichainSepolia", aliases: ["unichain-testnet"], tokens: [usdc("0x31d0220469e10c4E71834a79b1f276d740d3768F")] },
  {
    slug: "worldchain-sepolia",
    viem: "worldchainSepolia",
    aliases: ["world-chain-sepolia"],
    tokens: [usdc("0x66145f38cBAC35Ca6F1Dfb4914dF98F1614aeA88"), eurc("0xe479EcA5740Ac65d6E1823bea2f1C08Bc14e954F")],
  },
  { slug: "ink-sepolia", viem: "inkSepolia", tokens: [usdc("0xFabab97dCE620294D2B0b0e46C68964e326300Ac")] },
  { slug: "zora-sepolia", viem: "zoraSepolia" },
  { slug: "mode-sepolia", viem: "modeTestnet", aliases: ["mode-testnet"] },
  { slug: "soneium-minato", viem: "soneiumMinato", aliases: ["minato"] },
  { slug: "shape-sepolia", viem: "shapeSepolia" },
  { slug: "abstract-testnet", viem: "abstractTestnet" },
  { slug: "taiko-hoodi", viem: "taikoHoodi" },
  { slug: "mantle-sepolia", viem: "mantleSepoliaTestnet" },
  {
    slug: "mantle-hoodi",
    chainId: 50002,
    name: "Mantle Hoodi",
    rpc: "https://rpc.hoodi.mantle.xyz",
    explorer: "https://explorer.hoodi.mantle.xyz",
    native: { symbol: "MNT", decimals: 18 },
  },
  {
    slug: "morph-hoodi",
    chainId: 2910,
    name: "Morph Hoodi",
    rpc: "https://rpc-hoodi.morph.network",
    native: eth,
    tokens: [usdc("0x7433b41C6c5e1d58D4Da99483609520255ab661B")],
  },
  { slug: "robinhood-testnet", viem: "robinhoodTestnet" },
  { slug: "giwa-sepolia", viem: "giwaSepolia" },
  { slug: "megaeth-testnet", viem: "megaethTestnet", aliases: ["megaeth"] },
  { slug: "codex-testnet", viem: "codexTestnet", aliases: ["codex-sepolia"], tokens: [usdc("0x6d7f141b6819C2c9CC2f818e6ad549E7Ca090F8f")] },

  // ── Alt-L1 EVM testnets ────────────────────────────────────────────────
  { slug: "bsc-testnet", viem: "bscTestnet", rpc: "https://bsc-testnet-rpc.publicnode.com", aliases: ["bnb-testnet", "bsc-chapel"] },
  { slug: "celo-sepolia", viem: "celoSepolia", tokens: [usdc("0x01C5C0122039549AD1493B8220cABEdD739BC44E")] },
  { slug: "celo-alfajores", viem: "celoAlfajores", aliases: ["alfajores"], deprecated: "retired 2025-09-30; use celo-sepolia" },
  { slug: "monad-testnet", viem: "monadTestnet", aliases: ["monad"], tokens: [usdc("0x534b2f3A21130d7a60830c2Df862319e593943A3")] },
  { slug: "berachain-bepolia", viem: "berachainBepolia", aliases: ["bepolia"] },
  { slug: "sei-testnet", viem: "seiTestnet", aliases: ["sei-atlantic"], tokens: [usdc("0x4fCF1784B31630811181f670Aea7A7bEF803eaED")] },
  {
    slug: "sonic-testnet",
    chainId: 14601,
    name: "Sonic Testnet",
    rpc: "https://rpc.testnet.soniclabs.com",
    explorer: "https://testnet.sonicscan.org",
    native: { symbol: "S", decimals: 18 },
    tokens: [usdc("0x0BA304580ee7c9a980CF72e55f5Ed2E9fd30Bc51")],
  },
  { slug: "sonic-blaze", viem: "sonicBlazeTestnet", deprecated: "sunset 2026-05-01; use sonic-testnet" },
  { slug: "plume-testnet", viem: "plumeSepolia", aliases: ["plume-sepolia"], tokens: [usdc("0xcB5f30e335672893c7eb944B374c196392C19D18")] },
  {
    slug: "hyperevm-testnet",
    viem: "hyperliquidEvmTestnet",
    aliases: ["hyperliquid-testnet", "hyperevm"],
    tokens: [usdc("0x2B3370eE501B4a559b57D449569354196457D8Ab")],
  },
  {
    slug: "arc-testnet",
    viem: "arcTestnet",
    aliases: ["arc"],
    // USDC is Arc's gas token; this ERC-20 interface reads the same balance at 6 decimals.
    tokens: [usdc("0x3600000000000000000000000000000000000000"), eurc("0x89B50855Aa3bE2F677cD6303Cec089B5F319D72a")],
  },
  { slug: "gnosis-chiado", viem: "gnosisChiado", aliases: ["chiado"] },
  { slug: "story-aeneid", viem: "storyAeneid", rpc: "https://aeneid.storyrpc.io", aliases: ["aeneid"] },
  { slug: "somnia-testnet", viem: "somniaTestnet" },
  { slug: "citrea-testnet", viem: "citreaTestnet" },
  { slug: "stable-testnet", viem: "stableTestnet" },
  {
    slug: "cronos-testnet",
    viem: "cronosTestnet",
    tokens: [usdc("0xEb33dc5fac03833e132593659e1dE7256aB59794"), eurc("0x31f7538adb53cF16350e6B0c89d03D91b7D12c46")],
  },
  { slug: "injective-testnet", viem: "injectiveTestnet", tokens: [usdc("0x0C382e685bbeeFE5d3d9C29e29E341fEE8E84C5d")] },
  {
    slug: "plasma-testnet",
    viem: "plasmaTestnet",
    tokens: [usdc("0xE67Fb267022cBA8064Dd388CC2FED724F3120D9D"), eurc("0x98AfA0F93Dd993B736399f9074eDcEBD1985A330")],
  },
  { slug: "xlayer-testnet", viem: "xLayerTestnet", aliases: ["x-layer-testnet"], tokens: [usdc("0xDec90b78111Ba2fc6FC6d84d8B9ec159A2d4b9B3")] },
  { slug: "xdc-apothem", viem: "xdcTestnet", aliases: ["apothem"], tokens: [usdc("0xb5AB69F7bBada22B28e79C8FFAECe55eF1c771D4")] },
  // Hedera USDC (0.0.429274) is an HTS token: balanceOf reverts until the account exists and associates it.
  { slug: "hedera-testnet", viem: "hederaTestnet" },
  {
    slug: "edge-testnet",
    chainId: 33431,
    name: "Edge Testnet",
    rpc: "https://edge-testnet.g.alchemy.com/public",
    native: eth,
    tokens: [usdc("0x2d9F7CAD728051AA35Ecdc472a14cf8cDF5CFD6B")],
  },
  {
    slug: "pharos-testnet",
    chainId: 688689,
    name: "Pharos Atlantic Testnet",
    rpc: "https://atlantic.dplabs-internal.com",
    native: { symbol: "PHRS", decimals: 18 },
    tokens: [usdc("0xcfC8330f4BCAB529c625D12781b1C19466A9Fc8B")],
  },
  { slug: "blast-sepolia", viem: "blastSepolia", deprecated: "Blast wound down Oct 2026" },

  // ── Mainnets: balance only. gasmoney never funds these and refuses plain-text keys on them. ──
  { slug: "ethereum", viem: "mainnet", aliases: ["eth", "mainnet"], tokens: [usdc("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48")] },
  { slug: "base", viem: "base", tokens: [usdc("0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913")] },
  { slug: "arbitrum", viem: "arbitrum", aliases: ["arbitrum-one"], tokens: [usdc("0xaf88d065e77c8cC2239327C5EDb3A432268e5831")] },
  { slug: "optimism", viem: "optimism", aliases: ["op"], tokens: [usdc("0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85")] },
  { slug: "polygon", viem: "polygon", tokens: [usdc("0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359")] },

  // ── Solana ─────────────────────────────────────────────────────────────
  {
    slug: "solana-devnet",
    family: "solana",
    name: "Solana Devnet",
    rpc: "https://api.devnet.solana.com",
    explorer: "https://explorer.solana.com/?cluster=devnet",
    native: { symbol: "SOL", decimals: 9 },
    testnet: true,
    aliases: ["sol-devnet", "devnet"],
    tokens: [usdc("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU"), eurc("HzwqbKZw8HxMN6bF2yFZNrht3c2iXXzpKcFu7uBEDKtr")],
  },
  {
    slug: "solana-testnet",
    family: "solana",
    name: "Solana Testnet",
    rpc: "https://api.testnet.solana.com",
    explorer: "https://explorer.solana.com/?cluster=testnet",
    native: { symbol: "SOL", decimals: 9 },
    testnet: true,
    aliases: ["sol-testnet"],
  },
  {
    slug: "solana",
    family: "solana",
    name: "Solana",
    rpc: "https://api.mainnet-beta.solana.com",
    explorer: "https://explorer.solana.com",
    native: { symbol: "SOL", decimals: 9 },
    testnet: false,
    aliases: ["solana-mainnet", "sol"],
    tokens: [usdc("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v")],
  },
];
