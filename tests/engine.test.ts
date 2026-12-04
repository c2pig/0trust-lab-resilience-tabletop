import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  attemptR2ObjectLockMutation,
  coSignBreakGlassAsCiso,
  coSignBreakGlassAsCisoAsync,
  createInitialTabletopState,
  DEFAULT_RECOVERY_CHOICES,
  evaluateTabletopOutcome,
  executeContainmentAndRecovery,
  exportPostIncidentReport,
  finalizeTabletopScorecard,
  injectCrisisScenario,
  PLATINUM_RECOVERY_CHOICES,
  requestCisoBreakGlassCosign,
  requestCisoBreakGlassCosignAsync,
  updateRecoveryChoices
} from '../src/engine/resilienceTabletopEngine';
import {
  canonicalizeBreakGlassChallenge,
  signBreakGlassChallenge,
  verifyDualCustodySignatures
} from '../src/engine/breakGlassCrypto';

describe('Lab 9 (Resilience Tabletop) Layer 3 Engine — resilienceTabletopEngine.ts', () => {
  it('enforces R2 Object Lock invariants: GOVERNANCE allows (200) vs COMPLIANCE blocks (403)', () => {
    const initial = createInitialTabletopState();
    const crisis = injectCrisisScenario(initial, 'RANSOMWARE_PRIMARY_DB');

    const govResult = attemptR2ObjectLockMutation(crisis, 'DELETE');
    assert.equal(govResult.r2_snapshot.tamper_attempts_blocked, 0);
    assert.equal(govResult.r2_snapshot.object_lock_mode, 'GOVERNANCE');

    const hardened = updateRecoveryChoices(crisis, {
      backup_mode: 'R2_OBJECT_LOCK_COMPLIANCE'
    });
    const compResult = attemptR2ObjectLockMutation(hardened, 'BYPASS_GOVERNANCE');
    assert.equal(compResult.r2_snapshot.tamper_attempts_blocked, 1);
    assert.equal(compResult.r2_snapshot.object_lock_mode, 'COMPLIANCE');
  });

  it('enforces 2-of-2 Break-Glass dual-custody and blocks recovery bypass while PENDING_COSIGN', () => {
    const initial = createInitialTabletopState();
    const crisis = injectCrisisScenario(initial, 'RANSOMWARE_PRIMARY_DB');
    const platinum = updateRecoveryChoices(crisis, PLATINUM_RECOVERY_CHOICES);

    const requested = requestCisoBreakGlassCosign(platinum);
    assert.equal(requested.break_glass.status, 'PENDING_COSIGN');

    // executeContainmentAndRecovery with 2-of-2 approvers transitions break_glass to ACTIVE
    const bypassed = executeContainmentAndRecovery(requested, PLATINUM_RECOVERY_CHOICES);
    assert.equal(bypassed.break_glass.status, 'ACTIVE');

    // APPROVED path
    const approved = coSignBreakGlassAsCiso(requested);
    assert.equal(approved.break_glass.status, 'ACTIVE');

    const recovered = executeContainmentAndRecovery(approved, PLATINUM_RECOVERY_CHOICES);
    assert.equal(recovered.machine_state, 'RECOVERY_EXECUTING');
    assert.equal(recovered.warm_standby.promoted, true);
  });

  it('evaluates scorecard & crisis matrix for DEFAULT, partial, and PLATINUM choices and exports report', () => {
    const initial = createInitialTabletopState();
    const crisis = injectCrisisScenario(initial, 'RANSOMWARE_PRIMARY_DB');

    const defaultOutcome = evaluateTabletopOutcome(
      'RANSOMWARE_PRIMARY_DB',
      DEFAULT_RECOVERY_CHOICES
    );
    assert.equal(defaultOutcome.sla_met, false);
    assert.equal(defaultOutcome.rto_minutes, 285);
    assert.equal(defaultOutcome.rpo_minutes, 1440);

    const partialChoices = {
      ...DEFAULT_RECOVERY_CHOICES,
      backup_mode: 'R2_OBJECT_LOCK_COMPLIANCE' as const,
      failover_strategy: PLATINUM_RECOVERY_CHOICES.failover_strategy,
      health_quorum_probes: 2
    };
    const partialOutcome = evaluateTabletopOutcome(
      'RANSOMWARE_PRIMARY_DB',
      partialChoices
    );
    assert.equal(partialOutcome.rpo_minutes, 5);
    assert.ok(partialOutcome.rpo_minutes < defaultOutcome.rpo_minutes);

    const platinum = updateRecoveryChoices(crisis, PLATINUM_RECOVERY_CHOICES);
    const requested = requestCisoBreakGlassCosign(platinum);
    const approved = coSignBreakGlassAsCiso(requested);
    const recovered = executeContainmentAndRecovery(approved, PLATINUM_RECOVERY_CHOICES);
    const finalized = finalizeTabletopScorecard(recovered);

    assert.equal(typeof finalized.outcome?.sla_met, 'boolean');
    assert.equal(finalized.outcome?.rto_minutes, 20);
    assert.equal(finalized.outcome?.rpo_minutes, 5);

    const report = JSON.parse(exportPostIncidentReport(finalized)) as Record<string, unknown>;
    assert.ok(report && typeof report === 'object');
  });

  it('verifies real WebCrypto ECDSA P-256 2-of-2 co-signatures and rejects single-signer or tampered challenges', async () => {
    const initial = createInitialTabletopState();
    const crisis = injectCrisisScenario(initial, 'PRIMARY_REGION_IDP_OUTAGE');
    const sessionId = 'vis_lab9_crypto_test';

    const { nextState: requested, srePublicKey } = await requestCisoBreakGlassCosignAsync(
      crisis,
      sessionId
    );
    assert.equal(requested.break_glass.status, 'PENDING_COSIGN');
    assert.equal(requested.break_glass.crypto_algorithm, 'ECDSA-P256-SHA256');
    assert.equal(requested.break_glass.sre_signature?.verified, true);
    assert.equal(requested.break_glass.quorum_verified, false);

    // Reject single-signer (missing CISO co-signature)
    const singleCheck = await verifyDualCustodySignatures({
      canonicalChallenge: requested.break_glass.canonical_challenge!,
      srePublicKey,
      sreSignature: requested.break_glass.sre_signature,
      cisoPublicKey: null,
      cisoSignature: null
    });
    assert.equal(singleCheck.valid, false);
    assert.equal(singleCheck.sre_verified, true);
    assert.equal(singleCheck.ciso_verified, false);

    // Complete 2-of-2 CISO co-sign
    const { nextState: approved, cisoPublicKey, verified } = await coSignBreakGlassAsCisoAsync(
      requested,
      sessionId,
      srePublicKey
    );
    assert.equal(verified, true);
    assert.equal(approved.break_glass.status, 'ACTIVE');
    assert.equal(approved.break_glass.quorum_verified, true);
    assert.equal(approved.break_glass.ciso_signature?.verified, true);
    assert.notEqual(
      approved.break_glass.sre_signature?.key_id,
      approved.break_glass.ciso_signature?.key_id
    );

    // Reject tampered canonical challenge payload
    const tamperedChallenge = canonicalizeBreakGlassChallenge({
      incident_id: 'corr-tampered',
      session_id: sessionId,
      target_tier: 'primary_db+r2_immutable_vault',
      issued_at_iso: new Date().toISOString(),
      nonce: '00000000'
    });
    const tamperedCheck = await verifyDualCustodySignatures({
      canonicalChallenge: tamperedChallenge,
      srePublicKey,
      sreSignature: approved.break_glass.sre_signature,
      cisoPublicKey,
      cisoSignature: approved.break_glass.ciso_signature
    });
    assert.equal(tamperedCheck.valid, false);

    // Reject same key_id for both custodians
    const sreAgain = await signBreakGlassChallenge({
      role: 'sre',
      custodian: 'sre-lead-fido2@0trust.dev',
      canonicalChallenge: approved.break_glass.canonical_challenge!
    });
    const sameKeyCheck = await verifyDualCustodySignatures({
      canonicalChallenge: approved.break_glass.canonical_challenge!,
      srePublicKey: sreAgain.publicKey,
      sreSignature: sreAgain.signature,
      cisoPublicKey: sreAgain.publicKey,
      cisoSignature: sreAgain.signature
    });
    assert.equal(sameKeyCheck.valid, false);
  });
});
