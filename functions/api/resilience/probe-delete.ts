import { getGcpAccessToken, type GcpAuthEnv } from './_gcpAuth';
import { sanitizeErrorMessage } from '../_telemetry';

export interface KVNamespace {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
}

function sanitizeSessionId(raw: string | null | undefined): string {
  if (!raw) return 'demo-visitor';
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  return cleaned || 'demo-visitor';
}

function sanitizeSnapshotId(raw: string | null | undefined): string {
  if (!raw) return 'snap-r2-20261122-001';
  const cleaned = raw.replace(/[^a-zA-Z0-9_.-]/g, '').slice(0, 64);
  return cleaned || 'snap-r2-20261122-001';
}

export type ProbeAttemptedAction = 'DELETE' | 'BYPASS_GOVERNANCE' | 'SHORTEN_RETENTION';
export type ProbeObjectLockMode = 'COMPLIANCE' | 'GOVERNANCE' | 'NONE';

export interface ResilienceProbeEnv extends GcpAuthEnv {
  STATE_KV?: KVNamespace;
  ENVIRONMENT?: string;
  WORM_BUCKET_NAME?: string;
}

export interface ProbeDeleteRequest {
  sessionId?: string;
  scenario?: string;
  attempted_action?: ProbeAttemptedAction;
  object_lock_mode?: ProbeObjectLockMode;
  snapshot_id?: string;
  bucket?: string;
  object_key?: string;
  retain_until_iso?: string;
}

interface ResilienceSessionKvRecord {
  session_id: string;
  scenario: string;
  object_lock_mode: ProbeObjectLockMode;
  tamper_attempts_blocked: number;
  last_attempted_action: ProbeAttemptedAction;
  last_status: 'R2_IMMUTABILITY_HELD' | 'R2_UNLOCKED_RISK';
  updated_at: string;
}

const MAX_BODY_BYTES = 64 * 1024;
const KV_TTL_SECONDS = 3600;
const MAX_EPHEMERAL_ENTRIES = 256;
const EPHEMERAL_TTL_MS = KV_TTL_SECONDS * 1000;
const GCS_UPLOAD_BASE = 'https://storage.googleapis.com/upload/storage/v1/b';
const GCS_API_BASE = 'https://storage.googleapis.com/storage/v1/b';
const VALID_ACTIONS = new Set<ProbeAttemptedAction>([
  'DELETE',
  'BYPASS_GOVERNANCE',
  'SHORTEN_RETENTION'
]);
const VALID_MODES = new Set<ProbeObjectLockMode>(['COMPLIANCE', 'GOVERNANCE', 'NONE']);

const ephemeralResilienceStore = new Map<
  string,
  { record: ResilienceSessionKvRecord; expiresAt: number }
>();

function getEphemeralResilience(key: string): ResilienceSessionKvRecord | null {
  const entry = ephemeralResilienceStore.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    ephemeralResilienceStore.delete(key);
    return null;
  }
  return entry.record;
}

function setEphemeralResilience(key: string, record: ResilienceSessionKvRecord): void {
  const now = Date.now();
  for (const [k, v] of ephemeralResilienceStore) {
    if (now > v.expiresAt) ephemeralResilienceStore.delete(k);
  }
  if (ephemeralResilienceStore.has(key)) ephemeralResilienceStore.delete(key);
  while (ephemeralResilienceStore.size >= MAX_EPHEMERAL_ENTRIES) {
    const oldest = ephemeralResilienceStore.keys().next().value;
    if (oldest === undefined) break;
    ephemeralResilienceStore.delete(oldest);
  }
  ephemeralResilienceStore.set(key, { record, expiresAt: now + EPHEMERAL_TTL_MS });
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store'
    }
  });
}

function defaultRetainUntilIso(): string {
  return new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
}

function cloudSandboxRetainUntilIso(): string {
  return new Date(Date.now() + 5 * 60 * 1000).toISOString();
}

function extractSafeHeaders(headers: Headers): Record<string, string> {
  const allow = ['content-type', 'x-guploader-uploadid', 'x-goog-generation', 'date', 'server'];
  const out: Record<string, string> = {};
  for (const key of allow) {
    const val = headers.get(key);
    if (val) out[key] = val;
  }
  return out;
}

interface GcsWormProbeOutcome {
  ok: true;
  held: boolean;
  cloud_http_status: number;
  cloud_error_code?: string;
  cloud_error_message?: string;
  cloud_response_headers: Record<string, string>;
  retain_until_iso: string;
}

interface GcsWormProbeFallback {
  ok: false;
  reason: string;
}

async function executeLiveGcsWormProbe(params: {
  bucketName: string;
  objectKey: string;
  accessToken: string;
  objectLockMode: ProbeObjectLockMode;
  attemptedAction: ProbeAttemptedAction;
  sessionId: string;
  snapshotId: string;
  scenario: string;
  timestamp: string;
}): Promise<GcsWormProbeOutcome | GcsWormProbeFallback> {
  const {
    bucketName,
    objectKey,
    accessToken,
    objectLockMode,
    attemptedAction,
    sessionId,
    snapshotId,
    scenario,
    timestamp
  } = params;

  const retainUntilIso = cloudSandboxRetainUntilIso();
  const boundary = `lab9_worm_${Date.now().toString(36)}`;
  const metadata: Record<string, unknown> = {
    name: objectKey,
    contentType: 'application/json'
  };

  if (objectLockMode === 'COMPLIANCE') {
    metadata.retention = {
      mode: 'Locked',
      retainUntilTime: retainUntilIso
    };
  } else if (objectLockMode === 'GOVERNANCE') {
    metadata.retention = {
      mode: 'Unlocked',
      retainUntilTime: retainUntilIso
    };
  }

  const payloadJson = JSON.stringify({
    session_id: sessionId,
    snapshot_id: snapshotId,
    scenario,
    object_lock_mode: objectLockMode,
    created_at: timestamp
  });

  const multipartBody = [
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    JSON.stringify(metadata),
    `--${boundary}`,
    'Content-Type: application/json',
    '',
    payloadJson,
    `--${boundary}--`,
    ''
  ].join('\r\n');

  try {
    const uploadUrl = `${GCS_UPLOAD_BASE}/${encodeURIComponent(bucketName)}/o?uploadType=multipart`;
    const uploadRes = await fetch(uploadUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`
      },
      body: multipartBody,
      signal: AbortSignal.timeout(6000)
    });

    if (!uploadRes.ok) {
      const errText = await uploadRes.text().catch(() => '');
      return {
        ok: false,
        reason: `GCS seed upload failed (${uploadRes.status}): ${sanitizeErrorMessage(errText).slice(0, 160)}`
      };
    }

    const encodedObject = encodeURIComponent(objectKey);
    let probeRes: Response;

    if (attemptedAction === 'SHORTEN_RETENTION') {
      const shortenedTime = new Date(Date.now() + 10 * 1000).toISOString();
      const overrideQuery =
        objectLockMode === 'GOVERNANCE' ? '?overrideUnlockedRetention=true' : '';
      const patchUrl = `${GCS_API_BASE}/${encodeURIComponent(bucketName)}/o/${encodedObject}${overrideQuery}`;
      probeRes = await fetch(patchUrl, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          retention: {
            mode: objectLockMode === 'COMPLIANCE' ? 'Locked' : 'Unlocked',
            retainUntilTime: shortenedTime
          }
        }),
        signal: AbortSignal.timeout(6000)
      });
    } else {
      const bypass =
        attemptedAction === 'BYPASS_GOVERNANCE' || objectLockMode === 'GOVERNANCE';
      const overrideQuery = bypass ? '?overrideUnlockedRetention=true' : '';
      const deleteUrl = `${GCS_API_BASE}/${encodeURIComponent(bucketName)}/o/${encodedObject}${overrideQuery}`;
      probeRes = await fetch(deleteUrl, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${accessToken}`
        },
        signal: AbortSignal.timeout(6000)
      });
    }

    const safeHeaders = extractSafeHeaders(probeRes.headers);
    if (!probeRes.ok) {
      let cloudErrorCode = 'retentionPolicyNotMet';
      let cloudErrorMessage = `GCS rejected ${attemptedAction} with HTTP ${probeRes.status}`;
      try {
        const errBody = (await probeRes.json()) as {
          error?: { message?: string; errors?: Array<{ reason?: string }> };
        };
        if (errBody?.error?.errors?.[0]?.reason) {
          cloudErrorCode = errBody.error.errors[0].reason;
        }
        if (errBody?.error?.message) {
          cloudErrorMessage = sanitizeErrorMessage(errBody.error.message);
        }
      } catch {
        // Ignore non-JSON error body
      }

      return {
        ok: true,
        held: true,
        cloud_http_status: probeRes.status,
        cloud_error_code: cloudErrorCode,
        cloud_error_message: cloudErrorMessage,
        cloud_response_headers: safeHeaders,
        retain_until_iso: retainUntilIso
      };
    }

    return {
      ok: true,
      held: false,
      cloud_http_status: probeRes.status,
      cloud_response_headers: safeHeaders,
      retain_until_iso: retainUntilIso
    };
  } catch (err) {
    return {
      ok: false,
      reason: err instanceof Error ? sanitizeErrorMessage(err) : 'GCS probe network failure'
    };
  }
}

export async function onRequestPost(context: {
  request: Request;
  env: ResilienceProbeEnv;
}): Promise<Response> {
  const rawText = await context.request.text();
  if (rawText.length > MAX_BODY_BYTES) {
    return jsonResponse(
      {
        error: 'PAYLOAD_TOO_LARGE',
        message: 'Request payload exceeds 64KB limit.'
      },
      413
    );
  }

  let body: ProbeDeleteRequest = {};
  if (rawText.trim().length > 0) {
    try {
      body = JSON.parse(rawText) as ProbeDeleteRequest;
    } catch {
      return jsonResponse(
        {
          error: 'INVALID_JSON',
          message: 'Request body must be valid JSON.'
        },
        400
      );
    }
  }

  const sessionId = sanitizeSessionId(
    context.request.headers.get('X-Session-Id') || body.sessionId
  );
  const kvKey = `lab9:resilience:${sessionId}`;

  const attemptedAction: ProbeAttemptedAction =
    body.attempted_action && VALID_ACTIONS.has(body.attempted_action)
      ? body.attempted_action
      : 'DELETE';

  const objectLockMode: ProbeObjectLockMode =
    body.object_lock_mode && VALID_MODES.has(body.object_lock_mode)
      ? body.object_lock_mode
      : 'GOVERNANCE';

  const snapshotId = sanitizeSnapshotId(body.snapshot_id);
  const defaultSessionObjectKey = `sessions/${sessionId}/${snapshotId}.json`;
  const configuredBucket = context.env.WORM_BUCKET_NAME?.trim() || '';
  let bucket = (body.bucket || configuredBucket || '0trust-prod-immutable-backups').slice(0, 128);
  let objectKey = (body.object_key || defaultSessionObjectKey).slice(0, 180);
  let retainUntilIso = (body.retain_until_iso || defaultRetainUntilIso()).slice(0, 64);
  const scenario = (body.scenario || 'RANSOMWARE_PRIMARY_DB').slice(0, 64);
  const timestamp = new Date().toISOString();

  let existing: ResilienceSessionKvRecord | null = null;
  if (context.env.STATE_KV) {
    try {
      const raw = await context.env.STATE_KV.get(kvKey);
      if (raw) {
        existing = JSON.parse(raw) as ResilienceSessionKvRecord;
      }
    } catch {
      existing = null;
    }
  } else {
    existing = getEphemeralResilience(kvKey);
  }

  const prevBlocked = existing?.tamper_attempts_blocked ?? 0;
  const storageMode = context.env.STATE_KV ? 'cloudflare-kv' : 'ephemeral-edge';

  let executionMode: 'live-worm' | 'sandbox-fallback' = 'sandbox-fallback';
  let wormProvider = 'simulated-worm-fallback';
  let fallbackReason: string | undefined;
  let cloudHttpStatus: number | undefined;
  let cloudErrorCode: string | undefined;
  let cloudErrorMessage: string | undefined;
  let cloudResponseHeaders: Record<string, string> | undefined;
  let immutabilityHeld = objectLockMode === 'COMPLIANCE';

  if (configuredBucket) {
    const accessToken = await getGcpAccessToken(context.env);
    if (accessToken) {
      bucket = configuredBucket;
      objectKey = defaultSessionObjectKey;
      const gcsResult = await executeLiveGcsWormProbe({
        bucketName: configuredBucket,
        objectKey: defaultSessionObjectKey,
        accessToken,
        objectLockMode,
        attemptedAction,
        sessionId,
        snapshotId,
        scenario,
        timestamp
      });

      if (gcsResult.ok) {
        executionMode = 'live-worm';
        wormProvider = 'gcp-gcs-object-retention';
        retainUntilIso = gcsResult.retain_until_iso;
        cloudHttpStatus = gcsResult.cloud_http_status;
        cloudErrorCode = gcsResult.cloud_error_code;
        cloudErrorMessage = gcsResult.cloud_error_message;
        cloudResponseHeaders = gcsResult.cloud_response_headers;
        immutabilityHeld = gcsResult.held;
      } else {
        fallbackReason = gcsResult.reason;
      }
    } else {
      fallbackReason = 'GCP ADC access token unavailable in current runtime';
    }
  } else {
    fallbackReason = 'WORM_BUCKET_NAME not configured';
  }

  if (immutabilityHeld) {
    const nextBlocked = prevBlocked + 1;
    const record: ResilienceSessionKvRecord = {
      session_id: sessionId,
      scenario,
      object_lock_mode: objectLockMode,
      tamper_attempts_blocked: nextBlocked,
      last_attempted_action: attemptedAction,
      last_status: 'R2_IMMUTABILITY_HELD',
      updated_at: timestamp
    };

    if (context.env.STATE_KV) {
      await context.env.STATE_KV.put(kvKey, JSON.stringify(record), {
        expirationTtl: KV_TTL_SECONDS
      });
    } else {
      setEphemeralResilience(kvKey, record);
    }

    return jsonResponse(
      {
        status: 'R2_IMMUTABILITY_HELD',
        http_status: 403,
        error_code: 'ObjectLockComplianceViolation',
        attempted_action: attemptedAction,
        object_lock_mode: objectLockMode,
        snapshot_id: snapshotId,
        bucket,
        object_key: objectKey,
        retain_until_iso: retainUntilIso,
        tamper_attempts_blocked: nextBlocked,
        invariant: 'OBJECT_LOCK_IMMUTABLE',
        storage: storageMode,
        kv_ttl_seconds: KV_TTL_SECONDS,
        execution_mode: executionMode,
        worm_provider: wormProvider,
        ...(cloudHttpStatus !== undefined ? { cloud_http_status: cloudHttpStatus } : {}),
        ...(cloudErrorCode ? { cloud_error_code: cloudErrorCode } : {}),
        ...(cloudErrorMessage ? { cloud_error_message: cloudErrorMessage } : {}),
        ...(cloudResponseHeaders ? { cloud_response_headers: cloudResponseHeaders } : {}),
        ...(fallbackReason ? { fallback_reason: fallbackReason } : {}),
        timestamp,
        message:
          executionMode === 'live-worm'
            ? `Fail-closed (${wormProvider}): Live cloud Object Retention Locked prevented ${attemptedAction} with HTTP ${cloudHttpStatus ?? 403} until ${retainUntilIso}.`
            : `Fail-closed: Object Lock COMPLIANCE mode prevents ${attemptedAction} until retention expiry (${retainUntilIso}), even for root/admin credentials.`
      },
      403
    );
  }

  const record: ResilienceSessionKvRecord = {
    session_id: sessionId,
    scenario,
    object_lock_mode: objectLockMode,
    tamper_attempts_blocked: prevBlocked,
    last_attempted_action: attemptedAction,
    last_status: 'R2_UNLOCKED_RISK',
    updated_at: timestamp
  };

  if (context.env.STATE_KV) {
    await context.env.STATE_KV.put(kvKey, JSON.stringify(record), {
      expirationTtl: KV_TTL_SECONDS
    });
  } else {
    setEphemeralResilience(kvKey, record);
  }

  return jsonResponse(
    {
      status: 'R2_UNLOCKED_RISK',
      http_status: 200,
      attempted_action: attemptedAction,
      object_lock_mode: objectLockMode,
      snapshot_id: snapshotId,
      bucket,
      object_key: objectKey,
      retain_until_iso: retainUntilIso,
      tamper_attempts_blocked: prevBlocked,
      rpo_penalty_minutes: 1440,
      storage: storageMode,
      kv_ttl_seconds: KV_TTL_SECONDS,
      execution_mode: executionMode,
      worm_provider: wormProvider,
      ...(cloudHttpStatus !== undefined ? { cloud_http_status: cloudHttpStatus } : {}),
      ...(cloudResponseHeaders ? { cloud_response_headers: cloudResponseHeaders } : {}),
      ...(fallbackReason ? { fallback_reason: fallbackReason } : {}),
      timestamp,
      message:
        executionMode === 'live-worm'
          ? `WARNING (${wormProvider}): Live cloud snapshot was mutated/deleted (HTTP ${cloudHttpStatus ?? 204}) because retention was ${objectLockMode} (not COMPLIANCE/Locked — RPO degraded to 1440m).`
          : `WARNING: Backup snapshot mutated/deleted because Object Lock was in ${objectLockMode} mode (not COMPLIANCE — RPO degraded to 1440m).`
    },
    200
  );
}
