import crypto from "crypto";

function getKey(): Buffer {
  const fromEnv = process.env.SSN_ENCRYPTION_KEY;
  if (fromEnv) {
    const buf = Buffer.from(fromEnv, "base64");
    if (buf.length !== 32) {
      throw new Error("SSN_ENCRYPTION_KEY must be base64-encoded 32 bytes (256-bit)");
    }
    return buf;
  }

  // Interview-safe fallback: derive a stable 256-bit key from JWT_SECRET.
  // In production, ALWAYS set SSN_ENCRYPTION_KEY.
  const secret = process.env.JWT_SECRET || "temporary-secret-for-interview";
  return crypto.createHash("sha256").update(secret).digest();
}

export function encryptSSN(plain: string): string {
  const key = getKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);

  const ciphertext = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();

  // Format: enc:<iv>:<tag>:<ciphertext> (base64)
  return `enc:${iv.toString("base64")}:${tag.toString("base64")}:${ciphertext.toString("base64")}`;
}

export function isEncryptedSSN(value: string): boolean {
  return value.startsWith("enc:");
}
