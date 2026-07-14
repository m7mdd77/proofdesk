/**
 * TxLINE credential management.
 *
 * Flow (per https://txline.txodds.com/documentation/worldcup):
 *   1. POST /auth/guest/start          -> guest JWT (Authorization: Bearer)
 *   2. on-chain program.subscribe()    -> txSig  (free tier: no TxL required, only SOL fees)
 *   3. sign `${txSig}::${jwt}`         -> walletSignature (detached ed25519, base64)
 *   4. POST /api/token/activate        -> long-lived API token (X-Api-Token header)
 *
 * JWTs are renewed automatically on 401. Activation flow adapted from the
 * official runnable devnet examples (github.com/txodds/tx-on-chain, Apache-2.0).
 */
import axios, { AxiosInstance } from "axios";
import * as fs from "fs";
import * as path from "path";
import nacl from "tweetnacl";
import { CONFIG } from "../config";

export interface AuthState {
  jwt: string;
  apiToken: string;
}

export const authState: AuthState = { jwt: "", apiToken: "" };

const CACHE_FILE = path.join(CONFIG.dataDir, "credentials.json");

export async function renewJwt(): Promise<string> {
  const res = await axios.post(CONFIG.jwtUrl);
  authState.jwt = res.data.token;
  persist();
  return authState.jwt;
}

function persist() {
  try {
    fs.mkdirSync(CONFIG.dataDir, { recursive: true });
    fs.writeFileSync(CACHE_FILE, JSON.stringify({ apiToken: authState.apiToken }, null, 2));
  } catch {
    /* non-fatal */
  }
}

export function loadCachedApiToken(): string | undefined {
  try {
    const cached = JSON.parse(fs.readFileSync(CACHE_FILE, "utf8"));
    if (cached.apiToken) {
      authState.apiToken = cached.apiToken;
      return cached.apiToken;
    }
  } catch {
    /* no cache */
  }
  return undefined;
}

/** Axios client that always injects the latest credentials and renews the JWT on 401. */
export const apiClient: AxiosInstance = axios.create({ baseURL: CONFIG.apiBaseUrl, timeout: 30_000 });

apiClient.interceptors.request.use((req) => {
  if (authState.jwt) req.headers["Authorization"] = `Bearer ${authState.jwt}`;
  if (authState.apiToken) req.headers["X-Api-Token"] = authState.apiToken;
  return req;
});

let refreshing: Promise<string> | null = null;

apiClient.interceptors.response.use(
  (r) => r,
  async (error) => {
    const original = error.config;
    if (error.response?.status === 401 && !original._retry) {
      original._retry = true;
      refreshing = refreshing ?? renewJwt().finally(() => (refreshing = null));
      await refreshing;
      original.headers["Authorization"] = `Bearer ${authState.jwt}`;
      return apiClient(original);
    }
    return Promise.reject(error);
  }
);

/**
 * Ensure a full credential set exists.
 * - mock mode: guest start + activate against the mock feed (no chain involved)
 * - devnet/mainnet: on-chain free-tier subscribe + signed activation
 */
export async function ensureCredentials(): Promise<void> {
  if (!authState.jwt) await renewJwt();
  if (authState.apiToken) return;
  if (loadCachedApiToken()) return;

  if (CONFIG.mode === "mock") {
    const res = await axios.post(
      `${CONFIG.apiBaseUrl}/token/activate`,
      { txSig: "MOCK", walletSignature: "MOCK", leagues: [] },
      { headers: { Authorization: `Bearer ${authState.jwt}` } }
    );
    authState.apiToken = res.data.token || res.data;
    persist();
    return;
  }

  // Real network: perform the on-chain free-tier subscription.
  const { subscribeOnChain } = await import("../settlement/onchain");
  const { txSig, keypair } = await subscribeOnChain();

  const selectedLeagues: number[] = [];
  const messageString = `${txSig}:${selectedLeagues.join(",")}:${authState.jwt}`;
  const signatureBytes = nacl.sign.detached(new TextEncoder().encode(messageString), keypair.secretKey);
  const walletSignature = Buffer.from(signatureBytes).toString("base64");

  const res = await axios.post(
    `${CONFIG.apiBaseUrl}/token/activate`,
    { txSig, walletSignature, leagues: selectedLeagues },
    { headers: { Authorization: `Bearer ${authState.jwt}` } }
  );
  authState.apiToken = res.data.token || res.data;
  persist();
  console.log("[auth] API token activated via on-chain subscription", txSig);
}
