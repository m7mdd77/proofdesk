/**
 * ProofDesk configuration.
 *
 * MODE=mock   -> run against the bundled mock TxLINE feed (accelerated World Cup replay)
 * MODE=devnet -> run against https://txline-dev.txodds.com with a real on-chain
 *                free-tier subscription (World Cup & Int. Friendlies, service level 1)
 * MODE=mainnet-> run against https://txline.txodds.com (free tier levels 1 / 12)
 */
export type Mode = "mock" | "devnet" | "mainnet";

const MODE = (process.env.MODE as Mode) || "mock";

const NETWORKS = {
  mock: {
    apiOrigin: process.env.MOCK_ORIGIN || "http://localhost:4010",
    rpcUrl: "",
    programId: "6pW64gN1s2uqjHkn1unFeEjAwJkPGHoppGvS715wyP2J",
    tokenMint: "4Zao8ocPhmMgq7PdsYWyxvqySMGx7xb9cMftPMkEokRG",
  },
  devnet: {
    apiOrigin: "https://txline-dev.txodds.com",
    rpcUrl: process.env.ANCHOR_PROVIDER_URL || "https://api.devnet.solana.com",
    programId: "6pW64gN1s2uqjHkn1unFeEjAwJkPGHoppGvS715wyP2J",
    tokenMint: "4Zao8ocPhmMgq7PdsYWyxvqySMGx7xb9cMftPMkEokRG",
  },
  mainnet: {
    apiOrigin: "https://txline.txodds.com",
    rpcUrl: process.env.ANCHOR_PROVIDER_URL || "https://api.mainnet-beta.solana.com",
    programId: "9ExbZjAapQww1vfcisDmrngPinHTEfpjYRWMunJgcKaA",
    tokenMint: "Zhw9TVKp68a1QrftncMSd6ELXKDtpVMNuMGr1jNwdeL",
  },
} as const;

const net = NETWORKS[MODE];

export const CONFIG = {
  mode: MODE,
  apiOrigin: net.apiOrigin,
  apiBaseUrl: `${net.apiOrigin}/api`,
  jwtUrl: `${net.apiOrigin}/auth/guest/start`,
  rpcUrl: net.rpcUrl,
  programId: net.programId,
  tokenMint: net.tokenMint,
  walletPath: process.env.ANCHOR_WALLET || "./keys/wallet.json",
  serviceLevelId: Number(process.env.SERVICE_LEVEL_ID || 1),
  durationWeeks: Number(process.env.DURATION_WEEKS || 4),

  /** Dashboard / API server port */
  serverPort: Number(process.env.PORT || 8787),

  /** Trading parameters */
  bankroll: Number(process.env.BANKROLL || 10_000),
  minEdge: Number(process.env.MIN_EDGE || 0.04), // 4% probability edge required
  kellyFraction: Number(process.env.KELLY_FRACTION || 0.25),
  maxStakePct: Number(process.env.MAX_STAKE_PCT || 0.05),
  minOdds: 1.2,
  maxOdds: 12,

  /** Sharp-move detector: consensus implied-probability jump within window */
  sharpMoveThreshold: Number(process.env.SHARP_MOVE_THRESHOLD || 0.05),
  sharpMoveWindowMs: Number(process.env.SHARP_MOVE_WINDOW_MS || 90_000),

  /** Persistence */
  dataDir: process.env.DATA_DIR || "./data",
};

export function describeConfig(): string {
  return `mode=${CONFIG.mode} api=${CONFIG.apiBaseUrl} program=${CONFIG.programId}`;
}
