import type { BreakGlassCustodianSignature } from '../contracts/resilienceContract';

export interface BreakGlassChallengeInput {
  incident_id: string;
  session_id: string;
  target_tier: string;
  issued_at_iso: string;
  nonce: string;
}

function getSubtleCrypto(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('WebCrypto subtle API is unavailable in this environment.');
  }
  return subtle;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  const b64 =
    typeof btoa === 'function'
      ? btoa(binary)
      : Buffer.from(bytes).toString('base64');
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(b64url: string): Uint8Array {
  const padded = b64url.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64url.length + 3) % 4);
  if (typeof atob === 'function') {
    const bin = atob(padded);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  }
  return new Uint8Array(Buffer.from(padded, 'base64'));
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

export function canonicalizeBreakGlassChallenge(input: BreakGlassChallengeInput): string {
  return JSON.stringify({
    incident_id: input.incident_id,
    session_id: input.session_id,
    target_tier: input.target_tier,
    issued_at_iso: input.issued_at_iso,
    nonce: input.nonce
  });
}

export type WebCryptoKeyPair = {
  publicKey: CryptoKey;
  privateKey: CryptoKey;
};

export async function generateCustodianKeyPair(role: 'sre' | 'ciso'): Promise<{
  keyPair: WebCryptoKeyPair;
  keyId: string;
}> {
  const subtle = getSubtleCrypto();
  const keyPair = (await subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify']
  )) as WebCryptoKeyPair;
  const spki = await subtle.exportKey('spki', keyPair.publicKey);
  const digest = await subtle.digest('SHA-256', spki);
  const hex = Array.from(new Uint8Array(digest).slice(0, 6), (b) =>
    b.toString(16).padStart(2, '0')
  ).join('');
  return {
    keyPair,
    keyId: `kid-${role}-p256-${hex}`
  };
}

export async function signBreakGlassChallenge(params: {
  role: 'sre' | 'ciso';
  custodian: string;
  canonicalChallenge: string;
  keyPair?: WebCryptoKeyPair;
  keyId?: string;
}): Promise<{
  signature: BreakGlassCustodianSignature;
  publicKey: CryptoKey;
}> {
  const subtle = getSubtleCrypto();
  const generated =
    params.keyPair && params.keyId
      ? { keyPair: params.keyPair, keyId: params.keyId }
      : await generateCustodianKeyPair(params.role);

  const encoded = new TextEncoder().encode(params.canonicalChallenge);
  const rawSig = await subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    generated.keyPair.privateKey,
    toArrayBuffer(encoded)
  );

  const signatureB64Url = toBase64Url(new Uint8Array(rawSig));
  const verified = await verifyBreakGlassSignature(
    generated.keyPair.publicKey,
    params.canonicalChallenge,
    signatureB64Url
  );

  return {
    signature: {
      custodian: params.custodian,
      role: params.role,
      key_id: generated.keyId,
      algorithm: 'ECDSA-P256-SHA256',
      signature_b64url: signatureB64Url,
      verified,
      signed_at_iso: new Date().toISOString()
    },
    publicKey: generated.keyPair.publicKey
  };
}

export async function verifyBreakGlassSignature(
  publicKey: CryptoKey,
  canonicalChallenge: string,
  signatureB64Url: string
): Promise<boolean> {
  try {
    const subtle = getSubtleCrypto();
    const encoded = new TextEncoder().encode(canonicalChallenge);
    const sigBytes = fromBase64Url(signatureB64Url);
    return await subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      publicKey,
      toArrayBuffer(sigBytes),
      toArrayBuffer(encoded)
    );
  } catch {
    return false;
  }
}

export async function verifyDualCustodySignatures(params: {
  canonicalChallenge: string;
  srePublicKey: CryptoKey | null;
  sreSignature: BreakGlassCustodianSignature | null | undefined;
  cisoPublicKey: CryptoKey | null;
  cisoSignature: BreakGlassCustodianSignature | null | undefined;
}): Promise<{
  valid: boolean;
  sre_verified: boolean;
  ciso_verified: boolean;
  reason?: string;
}> {
  if (!params.srePublicKey || !params.sreSignature) {
    return {
      valid: false,
      sre_verified: false,
      ciso_verified: false,
      reason: 'Missing Seat 1 (SRE) ECDSA P-256 signature'
    };
  }
  if (!params.cisoPublicKey || !params.cisoSignature) {
    const sreOk = await verifyBreakGlassSignature(
      params.srePublicKey,
      params.canonicalChallenge,
      params.sreSignature.signature_b64url
    );
    return {
      valid: false,
      sre_verified: sreOk,
      ciso_verified: false,
      reason: 'Missing Seat 2 (CISO) ECDSA P-256 co-signature (2-of-2 required)'
    };
  }
  if (params.sreSignature.key_id === params.cisoSignature.key_id) {
    return {
      valid: false,
      sre_verified: false,
      ciso_verified: false,
      reason: 'Dual-custody requires two distinct custodian keys'
    };
  }

  const [sreOk, cisoOk] = await Promise.all([
    verifyBreakGlassSignature(
      params.srePublicKey,
      params.canonicalChallenge,
      params.sreSignature.signature_b64url
    ),
    verifyBreakGlassSignature(
      params.cisoPublicKey,
      params.canonicalChallenge,
      params.cisoSignature.signature_b64url
    )
  ]);

  if (!sreOk || !cisoOk) {
    return {
      valid: false,
      sre_verified: sreOk,
      ciso_verified: cisoOk,
      reason: !sreOk
        ? 'Seat 1 (SRE) ECDSA signature verification failed'
        : 'Seat 2 (CISO) ECDSA signature verification failed'
    };
  }

  return {
    valid: true,
    sre_verified: true,
    ciso_verified: true
  };
}
