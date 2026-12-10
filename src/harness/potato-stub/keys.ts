/**
 * The stub's test signing keys (M05.01). Generated each time a stub starts and never written to
 * disk, so no key file can end up in the repo (M05.T10).
 */
import { createSign, generateKeyPairSync, randomBytes, type KeyObject } from "node:crypto";
import { exportJWK, type JWK } from "jose";

export interface StubKeys {
  kid: string;
  /** The public key as a JWK, ready for `/.well-known/jwks.json`. */
  publicJwk: JWK;
  /** RS256-sign a JWT with the stub's real key. */
  sign(claims: Record<string, unknown>): string;
  /** RS256-sign with a different key that has the same `kid`: a "bad signature" token. */
  signWithWrongKey(claims: Record<string, unknown>): string;
}

const b64url = (value: Buffer | string): string => Buffer.from(value).toString("base64url");

function signJwt(privateKey: KeyObject, kid: string, claims: Record<string, unknown>): string {
  const head = b64url(JSON.stringify({ alg: "RS256", typ: "JWT", kid }));
  const body = b64url(JSON.stringify(claims));
  const signature = createSign("RSA-SHA256").update(`${head}.${body}`).sign(privateKey);
  return `${head}.${body}.${b64url(signature)}`;
}

export async function generateStubKeys(): Promise<StubKeys> {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const wrong = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const kid = `stub-${randomBytes(6).toString("hex")}`;
  const publicJwk: JWK = { ...(await exportJWK(publicKey)), kid, alg: "RS256", use: "sig" };
  return {
    kid,
    publicJwk,
    sign: (claims) => signJwt(privateKey, kid, claims),
    signWithWrongKey: (claims) => signJwt(wrong.privateKey, kid, claims),
  };
}
