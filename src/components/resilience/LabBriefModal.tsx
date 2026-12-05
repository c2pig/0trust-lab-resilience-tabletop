import React, { useEffect, useState } from 'react';
import { LayoutGrid, X } from 'lucide-react';

export interface LabBriefModalProps {
  open: boolean;
  onClose: () => void;
  userName?: string | null;
}

type BriefTab = 'scenarios' | 'objective' | 'architecture';

function useCampusUserName(open: boolean, propUserName?: string | null): string | null {
  const [fetchedName, setFetchedName] = useState<string | null>(null);

  useEffect(() => {
    if (!open || propUserName !== undefined) return;
    let cancelled = false;
    fetch('/api/campus/me', { credentials: 'include', cache: 'no-store' })
      .then(async (res) => {
        if (!res.ok) return null;
        return (await res.json()) as { authenticated?: boolean; name?: string | null };
      })
      .then((data) => {
        if (!cancelled && data?.authenticated && typeof data.name === 'string' && data.name.trim()) {
          setFetchedName(data.name.trim());
        }
      })
      .catch(() => {
        // Ignore when running locally or unauthenticated
      });
    return () => {
      cancelled = true;
    };
  }, [open, propUserName]);

  return propUserName !== undefined ? propUserName : fetchedName;
}

export function LabBriefModal({ open, onClose, userName }: LabBriefModalProps): React.ReactElement | null {
  const [activeTab, setActiveTab] = useState<BriefTab>('scenarios');
  const resolvedUserName = useCampusUserName(open, userName);
  const defenderName = resolvedUserName || 'You';

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Lab Brief"
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 60,
        backgroundColor: 'rgba(15, 23, 42, 0.55)',
        backdropFilter: 'blur(3px)',
        overflowY: 'auto',
        WebkitOverflowScrolling: 'touch',
        display: 'flex',
        alignItems: 'flex-start',
        justifyContent: 'center',
        padding: '20px 16px'
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: '940px',
          margin: 'auto',
          backgroundColor: 'var(--bg-surface)',
          border: '1px solid var(--border-subtle)',
          borderRadius: 'var(--radius-lg)',
          boxShadow: 'var(--shadow-lg)',
          overflow: 'hidden'
        }}
      >
        {/* Modal Header */}
        <div
          style={{
            padding: '14px 18px',
            borderBottom: '1px solid var(--border-subtle)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
            backgroundColor: 'var(--bg-canvas)'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <span
              style={{
                width: '28px',
                height: '28px',
                borderRadius: '6px',
                backgroundColor: 'var(--accent-primary-dim)',
                color: 'var(--accent-primary-ink)',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center'
              }}
            >
              <LayoutGrid size={15} />
            </span>
            <div>
              <h2 style={{ fontSize: '15px', fontWeight: 700, color: 'var(--text-primary)', margin: 0 }}>
                Lab Brief · Chaos &amp; Cyber Resilience Tabletop Simulator
              </h2>
              <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                Understand the 2-seat crisis scenarios, WORM &amp; 2-of-2 break-glass objective, and architecture.
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="btn btn-sm"
            aria-label="Close Lab Brief"
            style={{ padding: '4px 8px' }}
          >
            <X size={15} />
          </button>
        </div>

        {/* Tab Switcher */}
        <div
          style={{
            display: 'flex',
            gap: '20px',
            padding: '0 18px',
            borderBottom: '1px solid var(--border-subtle)',
            backgroundColor: 'var(--bg-surface)'
          }}
        >
          {(
            [
              { id: 'scenarios', label: '1. Scenarios' },
              { id: 'objective', label: '2. Objective' },
              { id: 'architecture', label: '3. Architecture' }
            ] as const
          ).map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                style={{
                  padding: '11px 2px',
                  fontSize: '13px',
                  fontWeight: active ? 700 : 500,
                  color: active ? 'var(--accent-primary-ink)' : 'var(--text-secondary)',
                  background: 'transparent',
                  border: 'none',
                  borderBottom: active ? '2px solid var(--accent-primary)' : '2px solid transparent',
                  cursor: 'pointer'
                }}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Modal Body */}
        <div style={{ padding: '18px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {activeTab === 'scenarios' && (
            <>
              <div style={{ fontSize: '13px', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                This 2-seat War Room starts in a <strong>vulnerable baseline</strong> so you can observe
                real backup deletion risks, single-admin break-glass blocks, and cold-rebuild SLA breaches
                before hardening controls.
              </div>

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
                  gap: '12px'
                }}
              >
                <div className="pane" style={{ padding: '14px' }}>
                  <div className="badge badge-crimson" style={{ marginBottom: '8px' }}>
                    Scenario 1 · Ransomware DB
                  </div>
                  <div style={{ fontWeight: 700, fontSize: '13.5px', marginBottom: '6px' }}>
                    Ransomware Encrypts Primary DB
                  </div>
                  <p style={{ fontSize: '12.5px', color: 'var(--text-secondary)', margin: 0, lineHeight: 1.45 }}>
                    Compromised CI runner encrypts primary tablespaces and fires automated{' '}
                    <code>DELETE</code> and retention-shortening calls against backup storage.
                  </p>
                </div>

                <div className="pane" style={{ padding: '14px' }}>
                  <div className="badge badge-amber" style={{ marginBottom: '8px' }}>
                    Scenario 2 · Region + IdP 503
                  </div>
                  <div style={{ fontWeight: 700, fontSize: '13.5px', marginBottom: '6px' }}>
                    Primary Cloud Region &amp; IdP Outage
                  </div>
                  <p style={{ fontSize: '12.5px', color: 'var(--text-secondary)', margin: 0, lineHeight: 1.45 }}>
                    Primary region blacks out while Okta/Entra returns <code>HTTP 503</code>, requiring
                    IdP-independent 2-of-2 ECDSA P-256 hardware break-glass.
                  </p>
                </div>

                <div className="pane" style={{ padding: '14px' }}>
                  <div className="badge badge-blue" style={{ marginBottom: '8px' }}>
                    Scenario 3 · Insider Tamper
                  </div>
                  <div style={{ fontWeight: 700, fontSize: '13.5px', marginBottom: '6px' }}>
                    Insider Compromised Admin Token
                  </div>
                  <p style={{ fontSize: '12.5px', color: 'var(--text-secondary)', margin: 0, lineHeight: 1.45 }}>
                    Hijacked privileged admin token attempts <code>overrideUnlockedRetention</code> /{' '}
                    <code>BYPASS_GOVERNANCE</code>. Only <code>COMPLIANCE</code> (Locked) holds with{' '}
                    <code>HTTP 403</code>.
                  </p>
                </div>
              </div>
            </>
          )}

          {activeTab === 'objective' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                  gap: '12px'
                }}
              >
                <div className="pane" style={{ padding: '14px' }}>
                  <div className="badge badge-blue" style={{ marginBottom: '8px' }}>
                    Seat 1 · Alex Rivera (SRE)
                  </div>
                  <div style={{ fontWeight: 700, fontSize: '13px', marginBottom: '4px' }}>
                    1. Inject Crisis &amp; Probe WORM
                  </div>
                  <p style={{ fontSize: '12.5px', color: 'var(--text-secondary)', margin: 0 }}>
                    Observe how <code>GOVERNANCE</code>/unlocked backups fail with{' '}
                    <code>RPO 1440m</code>, then switch to <code>COMPLIANCE</code> (Locked) to trigger
                    a real cloud <code>403</code> WORM block.
                  </p>
                </div>

                <div className="pane" style={{ padding: '14px' }}>
                  <div className="badge badge-amber" style={{ marginBottom: '8px' }}>
                    Seat 1 → Seat 2 · Dual Custody
                  </div>
                  <div style={{ fontWeight: 700, fontSize: '13px', marginBottom: '4px' }}>
                    2. Sign 2-of-2 ECDSA Break-Glass
                  </div>
                  <p style={{ fontSize: '12.5px', color: 'var(--text-secondary)', margin: 0 }}>
                    Seat 1 (SRE) signs the canonical challenge (1/2), then Seat 2 ({defenderName}, CISO)
                    co-signs (2/2) with WebCrypto ECDSA P-256 (15m max TTL).
                  </p>
                </div>

                <div className="pane" style={{ padding: '14px' }}>
                  <div className="badge badge-emerald" style={{ marginBottom: '8px' }}>
                    Stage 3 · Platinum SLA
                  </div>
                  <div style={{ fontWeight: 700, fontSize: '13px', marginBottom: '4px' }}>
                    3. Achieve Platinum Recovery
                  </div>
                  <p style={{ fontSize: '12.5px', color: 'var(--text-secondary)', margin: 0 }}>
                    Combine <code>COMPLIANCE</code> WORM + <code>WARM_STANDBY</code> (quorum ≥ 2) +
                    verified 2-of-2 Break-Glass for <code>RTO 20m / RPO 5m / 100 pts</code>.
                  </p>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'architecture' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div style={{ fontSize: '12.5px', color: 'var(--text-secondary)' }}>
                Public-safe execution topology: Cloud Run executes per-session GCS Object Retention probes
                and Firestore TTL state, while browser WebCrypto verifies 2-of-2 ECDSA P-256 break-glass
                co-signatures.
              </div>
              <div
                style={{
                  border: '1px solid var(--border-subtle)',
                  borderRadius: 'var(--radius-md)',
                  backgroundColor: '#f8fafc',
                  padding: '12px',
                  overflowX: 'auto'
                }}
              >
                <svg
                  viewBox="0 0 820 230"
                  width="100%"
                  role="img"
                  aria-label="Lab 9 Resilience Tabletop Architecture"
                  style={{ display: 'block', minWidth: '620px' }}
                >
                  <rect x="12" y="24" width="180" height="78" rx="10" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1.5" />
                  <text x="102" y="48" textAnchor="middle" fontSize="12" fontWeight="700" fill="#0f172a">
                    2-Seat War Room SPA
                  </text>
                  <text x="102" y="67" textAnchor="middle" fontSize="10.5" fill="#475569">
                    Seat 1 (SRE) + Seat 2 (CISO)
                  </text>
                  <text x="102" y="84" textAnchor="middle" fontSize="10" fill="#0369a1">
                    WebCrypto ECDSA P-256 (2-of-2)
                  </text>

                  <line x1="192" y1="63" x2="246" y2="63" stroke="#64748b" strokeWidth="1.8" />
                  <polygon points="246,58 256,63 246,68" fill="#64748b" />

                  <rect x="256" y="24" width="160" height="78" rx="10" fill="#eff6ff" stroke="#93c5fd" strokeWidth="1.5" />
                  <text x="336" y="48" textAnchor="middle" fontSize="12" fontWeight="700" fill="#1e3a8a">
                    0trust-lab-router
                  </text>
                  <text x="336" y="67" textAnchor="middle" fontSize="10.5" fill="#1e40af">
                    Cloudflare Edge + Turnstile
                  </text>
                  <text x="336" y="84" textAnchor="middle" fontSize="10" fill="#3b82f6">
                    /api/resilience/*
                  </text>

                  <line x1="416" y1="63" x2="470" y2="63" stroke="#64748b" strokeWidth="1.8" />
                  <polygon points="470,58 480,63 470,68" fill="#64748b" />

                  <rect x="480" y="24" width="155" height="78" rx="10" fill="#ecfdf5" stroke="#6ee7b7" strokeWidth="1.5" />
                  <text x="557" y="48" textAnchor="middle" fontSize="12" fontWeight="700" fill="#065f46">
                    Cloud Run API
                  </text>
                  <text x="557" y="67" textAnchor="middle" fontSize="10.5" fill="#047857">
                    POST /probe-delete
                  </text>
                  <text x="557" y="84" textAnchor="middle" fontSize="10" fill="#059669">
                    min_instances=0 · ADC
                  </text>

                  <line x1="635" y1="48" x2="675" y2="48" stroke="#059669" strokeWidth="1.8" />
                  <polygon points="675,43 685,48 675,53" fill="#059669" />

                  <rect x="685" y="14" width="122" height="68" rx="9" fill="#fef2f2" stroke="#fca5a5" strokeWidth="1.5" />
                  <text x="746" y="36" textAnchor="middle" fontSize="11" fontWeight="700" fill="#991b1b">
                    GCS WORM Vault
                  </text>
                  <text x="746" y="53" textAnchor="middle" fontSize="9.5" fill="#b91c1c">
                    Locked Retention
                  </text>
                  <text x="746" y="69" textAnchor="middle" fontSize="9.5" fill="#dc2626">
                    403 on DELETE/PATCH
                  </text>

                  <line x1="557" y1="102" x2="557" y2="142" stroke="#64748b" strokeWidth="1.8" />
                  <polygon points="552,142 557,152 562,142" fill="#64748b" />

                  <rect x="455" y="152" width="204" height="58" rx="9" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1.5" />
                  <text x="557" y="176" textAnchor="middle" fontSize="11.5" fontWeight="700" fill="#0f172a">
                    Firestore Native (kv_state)
                  </text>
                  <text x="557" y="195" textAnchor="middle" fontSize="10" fill="#475569">
                    lab9:resilience:&lt;sessionId&gt; · 1h TTL
                  </text>

                  <rect x="12" y="152" width="380" height="58" rx="9" fill="#fffbeb" stroke="#fcd34d" strokeWidth="1.5" />
                  <text x="202" y="176" textAnchor="middle" fontSize="11.5" fontWeight="700" fill="#92400e">
                    X-Ray Telemetry Drawer &amp; Deterministic SLA Engine
                  </text>
                  <text x="202" y="195" textAnchor="middle" fontSize="10" fill="#b45309">
                    Live WORM HTTP 403 Proof + Verified 2-of-2 ECDSA Key IDs
                  </text>
                </svg>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
