export interface GcpAuthEnv {
  GCP_ACCESS_TOKEN?: string;
}

const METADATA_TOKEN_URL =
  'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token';

/**
 * Resolves a GCP OAuth2 access token using Application Default Credentials (ADC)
 * via the Cloud Run / GCE Metadata Server, or an explicit GCP_ACCESS_TOKEN env override.
 * Never logs or returns the token in error messages.
 */
export async function getGcpAccessToken(env: GcpAuthEnv): Promise<string | null> {
  if (env.GCP_ACCESS_TOKEN && env.GCP_ACCESS_TOKEN.trim().length > 0) {
    return env.GCP_ACCESS_TOKEN.trim();
  }

  try {
    const res = await fetch(METADATA_TOKEN_URL, {
      method: 'GET',
      headers: {
        'Metadata-Flavor': 'Google'
      },
      signal: AbortSignal.timeout(3000)
    });
    if (!res.ok) {
      return null;
    }
    const data = (await res.json()) as { access_token?: string };
    return typeof data.access_token === 'string' && data.access_token.length > 0
      ? data.access_token
      : null;
  } catch {
    return null;
  }
}
