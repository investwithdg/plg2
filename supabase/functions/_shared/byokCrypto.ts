// AES-256-GCM encryption for BYOK provider keys.
// Ciphertext and IV are stored/transmitted as base64 TEXT.
// AAD: `${userId}:${provider}` cryptographically binds each ciphertext to its owner and provider,
// so a ciphertext stolen from one row cannot be replayed into another.

const ALGORITHM = "AES-GCM";
const IV_BYTES = 12; // 96-bit nonce as recommended for AES-GCM

function hexToBytes(hex: string): Uint8Array {
  if (hex.length !== 64) throw new Error("BYOK_ENCRYPTION_KEY must be 64 hex chars (32 bytes)");
  const bytes = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function base64Encode(buf: Uint8Array): string {
  let binary = "";
  for (const byte of buf) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function base64Decode(s: string): Uint8Array {
  const binary = atob(s);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function aad(userId: string, provider: string): Uint8Array {
  return new TextEncoder().encode(`${userId}:${provider}`);
}

async function loadKey(): Promise<CryptoKey> {
  const hex = Deno.env.get("BYOK_ENCRYPTION_KEY");
  if (!hex) throw new Error("BYOK_ENCRYPTION_KEY secret not configured");
  return crypto.subtle.importKey("raw", hexToBytes(hex), ALGORITHM, false, ["encrypt", "decrypt"]);
}

export async function encryptProviderKey(
  plaintext: string,
  userId: string,
  provider: string,
): Promise<{ ciphertext: string; iv: string }> {
  const key = await loadKey();
  const ivBytes = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const enc = await crypto.subtle.encrypt(
    { name: ALGORITHM, iv: ivBytes, additionalData: aad(userId, provider) },
    key,
    new TextEncoder().encode(plaintext),
  );
  return { ciphertext: base64Encode(new Uint8Array(enc)), iv: base64Encode(ivBytes) };
}

export async function decryptProviderKey(
  ciphertext: string,
  iv: string,
  userId: string,
  provider: string,
): Promise<string> {
  const key = await loadKey();
  const plain = await crypto.subtle.decrypt(
    { name: ALGORITHM, iv: base64Decode(iv), additionalData: aad(userId, provider) },
    key,
    base64Decode(ciphertext),
  );
  return new TextDecoder().decode(plain);
}

/** Returns the first 3 and last 4 chars, e.g. "sk-...ab12" */
export function maskProviderKey(raw: string): string {
  if (raw.length <= 7) return "***";
  return `${raw.slice(0, 3)}...${raw.slice(-4)}`;
}
