import { createHash, createPublicKey, verify } from "node:crypto";

/** https://fal.ai/docs/model-apis/model-endpoints/webhooks */
const JWKS_URL = "https://rest.fal.ai/.well-known/jwks.json";
const JWKS_TTL_MS = 12 * 60 * 60_000;
const MAX_SKEW_SECONDS = 300;

type Jwk = { x?: string };
let cached: { keys: Jwk[]; at: number } | null = null;

async function falPublicKeys(): Promise<Jwk[]> {
  if (cached && Date.now() - cached.at < JWKS_TTL_MS) return cached.keys;
  const response = await fetch(JWKS_URL, { signal: AbortSignal.timeout(8_000) });
  if (!response.ok) throw new Error(`fal key list unavailable (${response.status}).`);
  const { keys } = (await response.json()) as { keys?: Jwk[] };
  cached = { keys: keys ?? [], at: Date.now() };
  return cached.keys;
}

export async function verifyFalWebhook(
  headers: Headers,
  rawBody: string,
  options: { keys?: Jwk[]; nowSeconds?: number } = {},
): Promise<boolean> {
  const requestId = headers.get("x-fal-webhook-request-id");
  const userId = headers.get("x-fal-webhook-user-id");
  const timestamp = headers.get("x-fal-webhook-timestamp");
  const signature = headers.get("x-fal-webhook-signature");
  if (!requestId || !userId || !timestamp || !signature) return false;

  const now = options.nowSeconds ?? Date.now() / 1000;
  const sent = Number(timestamp);
  if (!Number.isFinite(sent) || Math.abs(now - sent) > MAX_SKEW_SECONDS) return false;

  const bodyHash = createHash("sha256").update(rawBody).digest("hex");
  const message = Buffer.from([requestId, userId, timestamp, bodyHash].join("\n"));
  const signatureBytes = Buffer.from(signature, "hex");
  const keys = options.keys ?? (await falPublicKeys());

  return keys.some((key) => {
    if (!key.x) return false;
    try {
      const publicKey = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: key.x }, format: "jwk" });
      return verify(null, message, publicKey, signatureBytes);
    } catch {
      return false;
    }
  });
}
