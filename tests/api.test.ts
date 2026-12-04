import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { onRequestPost } from '../functions/api/resilience/probe-delete';
import { MemoryKvAdapter } from '../server/kvAdapter';

function makeProbeRequest(
  body: unknown,
  headers: Record<string, string> = {}
): Request {
  const rawBody = typeof body === 'string' ? body : JSON.stringify(body);
  return new Request('https://lab.0trust.dev/api/resilience/probe-delete', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...headers
    },
    body: rawBody
  });
}

describe('Lab 9 (Resilience Tabletop) Layer 2 API — functions/api/resilience/probe-delete.ts', () => {
  it('allows privileged delete in GOVERNANCE mode (200 R2_UNLOCKED_RISK) and NONE mode', async () => {
    const kv = new MemoryKvAdapter({ labSlug: 'resilience-tabletop' });

    const govRes = await onRequestPost({
      request: makeProbeRequest({
        sessionId: 'gov-session-1',
        attempted_action: 'DELETE',
        object_lock_mode: 'GOVERNANCE'
      }),
      env: { STATE_KV: kv, ENVIRONMENT: 'test' }
    });
    assert.equal(govRes.status, 200);
    const govJson = (await govRes.json()) as {
      status: string;
      tamper_attempts_blocked: number;
    };
    assert.equal(govJson.status, 'R2_UNLOCKED_RISK');
    assert.equal(govJson.tamper_attempts_blocked, 0);

    const noneRes = await onRequestPost({
      request: makeProbeRequest({
        sessionId: 'none-session-1',
        attempted_action: 'SHORTEN_RETENTION',
        object_lock_mode: 'NONE'
      }),
      env: { STATE_KV: kv, ENVIRONMENT: 'test' }
    });
    assert.equal(noneRes.status, 200);
    const noneJson = (await noneRes.json()) as { status: string; tamper_attempts_blocked: number };
    assert.equal(noneJson.status, 'R2_UNLOCKED_RISK');
    assert.equal(noneJson.tamper_attempts_blocked, 0);
  });

  it('blocks even root/break-glass delete in COMPLIANCE mode (403 R2_IMMUTABILITY_HELD) and increments counter', async () => {
    const kv = new MemoryKvAdapter({ labSlug: 'resilience-tabletop' });
    const sessionId = 'compliance-session-1';

    const res1 = await onRequestPost({
      request: makeProbeRequest({
        sessionId,
        attempted_action: 'BYPASS_GOVERNANCE',
        object_lock_mode: 'COMPLIANCE'
      }),
      env: { STATE_KV: kv, ENVIRONMENT: 'test' }
    });
    assert.equal(res1.status, 403);
    const json1 = (await res1.json()) as {
      status: string;
      error_code: string;
      invariant: string;
      tamper_attempts_blocked: number;
    };
    assert.equal(json1.status, 'R2_IMMUTABILITY_HELD');
    assert.equal(json1.error_code, 'ObjectLockComplianceViolation');
    assert.equal(json1.invariant, 'OBJECT_LOCK_IMMUTABLE');
    assert.equal(json1.tamper_attempts_blocked, 1);

    const res2 = await onRequestPost({
      request: makeProbeRequest({
        sessionId,
        attempted_action: 'DELETE',
        object_lock_mode: 'COMPLIANCE'
      }),
      env: { STATE_KV: kv, ENVIRONMENT: 'test' }
    });
    assert.equal(res2.status, 403);
    const json2 = (await res2.json()) as { tamper_attempts_blocked: number };
    assert.equal(json2.tamper_attempts_blocked, 2);
  });

  it('rejects >64 KB payload (413) and malformed JSON (400) fail-closed', async () => {
    const kv = new MemoryKvAdapter({ labSlug: 'resilience-tabletop' });

    const res413 = await onRequestPost({
      request: makeProbeRequest({
        sessionId: 'oversized-session',
        padding: 'a'.repeat(65 * 1024)
      }),
      env: { STATE_KV: kv, ENVIRONMENT: 'test' }
    });
    assert.equal(res413.status, 413);
    assert.equal(((await res413.json()) as { error: string }).error, 'PAYLOAD_TOO_LARGE');

    const res400 = await onRequestPost({
      request: makeProbeRequest('{bad-json'),
      env: { STATE_KV: kv, ENVIRONMENT: 'test' }
    });
    assert.equal(res400.status, 400);
    assert.equal(((await res400.json()) as { error: string }).error, 'INVALID_JSON');
  });

  it('isolates session state in STATE_KV by X-Session-Id / sessionId', async () => {
    const kv = new MemoryKvAdapter({ labSlug: 'resilience-tabletop' });

    await onRequestPost({
      request: makeProbeRequest(
        { attempted_action: 'DELETE', object_lock_mode: 'COMPLIANCE' },
        { 'X-Session-Id': 'session-alpha' }
      ),
      env: { STATE_KV: kv, ENVIRONMENT: 'test' }
    });

    await onRequestPost({
      request: makeProbeRequest(
        { attempted_action: 'DELETE', object_lock_mode: 'GOVERNANCE' },
        { 'X-Session-Id': 'session-beta' }
      ),
      env: { STATE_KV: kv, ENVIRONMENT: 'test' }
    });

    const alphaRaw = await kv.get('lab9:resilience:session-alpha');
    const betaRaw = await kv.get('lab9:resilience:session-beta');
    assert.ok(alphaRaw);
    assert.ok(betaRaw);

    const alpha = JSON.parse(alphaRaw) as { tamper_attempts_blocked: number; last_status: string };
    const beta = JSON.parse(betaRaw) as { tamper_attempts_blocked: number; last_status: string };
    assert.equal(alpha.tamper_attempts_blocked, 1);
    assert.equal(alpha.last_status, 'R2_IMMUTABILITY_HELD');
    assert.equal(beta.tamper_attempts_blocked, 0);
    assert.equal(beta.last_status, 'R2_UNLOCKED_RISK');
  });

  it('returns sandbox-fallback when WORM_BUCKET_NAME or GCP token is absent and scopes object_key per session', async () => {
    const kv = new MemoryKvAdapter({ labSlug: 'resilience-tabletop' });
    const res = await onRequestPost({
      request: makeProbeRequest({
        sessionId: 'fallback-session-1',
        snapshot_id: 'snap-test-01',
        attempted_action: 'DELETE',
        object_lock_mode: 'COMPLIANCE'
      }),
      env: { STATE_KV: kv, ENVIRONMENT: 'test' }
    });
    assert.equal(res.status, 403);
    const json = (await res.json()) as {
      execution_mode: string;
      worm_provider: string;
      object_key: string;
      fallback_reason?: string;
    };
    assert.equal(json.execution_mode, 'sandbox-fallback');
    assert.equal(json.worm_provider, 'simulated-worm-fallback');
    assert.equal(json.object_key, 'sessions/fallback-session-1/snap-test-01.json');
    assert.ok(json.fallback_reason);
  });

  it('executes live-worm GCS Object Retention probes (403 COMPLIANCE Locked vs 204 GOVERNANCE Unlocked)', async () => {
    const kv = new MemoryKvAdapter({ labSlug: 'resilience-tabletop' });
    const originalFetch = globalThis.fetch;
    const calls: Array<{ url: string; method: string; body?: string }> = [];

    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method || 'GET';
      const body = typeof init?.body === 'string' ? init.body : undefined;
      calls.push({ url, method, body });

      if (url.includes('/upload/storage/v1/b/')) {
        return new Response(JSON.stringify({ name: 'ok' }), {
          status: 200,
          headers: { 'content-type': 'application/json', 'x-guploader-uploadid': 'up-123' }
        });
      }

      if (method === 'DELETE' && url.includes('overrideUnlockedRetention=true')) {
        return new Response(null, {
          status: 204,
          headers: { server: 'UploadServer' }
        });
      }

      if (method === 'DELETE') {
        return new Response(
          JSON.stringify({
            error: {
              code: 403,
              message: 'Object is under active retention and cannot be deleted.',
              errors: [{ reason: 'retentionPolicyNotMet' }]
            }
          }),
          {
            status: 403,
            headers: { 'content-type': 'application/json', server: 'UploadServer' }
          }
        );
      }

      return new Response('unexpected', { status: 500 });
    }) as typeof fetch;

    try {
      const compRes = await onRequestPost({
        request: makeProbeRequest({
          sessionId: 'live-session-1',
          snapshot_id: 'snap-live-1',
          attempted_action: 'DELETE',
          object_lock_mode: 'COMPLIANCE'
        }),
        env: {
          STATE_KV: kv,
          ENVIRONMENT: 'production',
          WORM_BUCKET_NAME: '0trust-lab9-worm-testproj',
          GCP_ACCESS_TOKEN: 'ya29.test-token'
        }
      });

      assert.equal(compRes.status, 403);
      const compJson = (await compRes.json()) as {
        status: string;
        execution_mode: string;
        worm_provider: string;
        cloud_http_status: number;
        cloud_error_code: string;
        bucket: string;
        object_key: string;
      };
      assert.equal(compJson.status, 'R2_IMMUTABILITY_HELD');
      assert.equal(compJson.execution_mode, 'live-worm');
      assert.equal(compJson.worm_provider, 'gcp-gcs-object-retention');
      assert.equal(compJson.cloud_http_status, 403);
      assert.equal(compJson.cloud_error_code, 'retentionPolicyNotMet');
      assert.equal(compJson.bucket, '0trust-lab9-worm-testproj');
      assert.equal(compJson.object_key, 'sessions/live-session-1/snap-live-1.json');
      assert.ok(calls[0]?.body?.includes('"mode":"Locked"'));

      const govRes = await onRequestPost({
        request: makeProbeRequest({
          sessionId: 'live-session-2',
          snapshot_id: 'snap-live-2',
          attempted_action: 'DELETE',
          object_lock_mode: 'GOVERNANCE'
        }),
        env: {
          STATE_KV: kv,
          ENVIRONMENT: 'production',
          WORM_BUCKET_NAME: '0trust-lab9-worm-testproj',
          GCP_ACCESS_TOKEN: 'ya29.test-token'
        }
      });

      assert.equal(govRes.status, 200);
      const govJson = (await govRes.json()) as {
        status: string;
        execution_mode: string;
        cloud_http_status: number;
        rpo_penalty_minutes: number;
      };
      assert.equal(govJson.status, 'R2_UNLOCKED_RISK');
      assert.equal(govJson.execution_mode, 'live-worm');
      assert.equal(govJson.cloud_http_status, 204);
      assert.equal(govJson.rpo_penalty_minutes, 1440);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
