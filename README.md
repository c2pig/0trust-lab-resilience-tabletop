# 0trust-lab-resilience-tabletop

**Lab 9 — Chaos & Cyber Resilience Tabletop Simulator** for [`c2pig/0trust.dev`](https://0trust.dev) (`/resilience-tabletop`, Archetype B).

Ransomware and primary IdP outage tabletop simulator with immutable Object Lock WORM probes, 2-of-2 FIDO2 break-glass quorum, and live RTO/RPO scoring.

- **Live Endpoint**: `https://lab.0trust.dev/resilience-tabletop`
- **Local Dev URL**: `http://localhost:5177/resilience-tabletop/`
- **API Prefix**: `/api/resilience`
- **Architecture & Diagrams**: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)

## Role-Play Seats

- **Alex Rivera** (`SRE · Failover War Room`) — *Chaos & Recovery War Room*
- **Morgan Vance** (`CISO · Out-of-Band FIDO2 Co-Signer`) — *2-of-2 Break-Glass Hardware Vault*

## Quick Start (Local Development)

The sandbox runs out of the box with in-memory state (`KV_BACKEND=memory`) and no external cloud secrets required:

```bash
npm ci
cp .env.example .env
npm run dev
```

This starts both the Vite frontend (`http://localhost:5177/resilience-tabletop/`) and the local Hono API server (`http://127.0.0.1:8080`, proxied via `/api`).

## Verification & Build

```bash
npm run typecheck
npm test
npm run build
npm run preview   # Preview built SPA on http://localhost:4177/resilience-tabletop/
```

## API Surface

- `/api/resilience-tabletop/probe-delete`

## Environment Variables

See [`.env.example`](.env.example) for all supported runtime, Firestore/KV, OTLP telemetry, and optional integration variables. Never commit `.env` or real credentials.
