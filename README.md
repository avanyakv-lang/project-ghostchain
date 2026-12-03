# GHOSTCHAIN

GHOSTCHAIN is a coded-storage simulator demonstrating Reed–Solomon recovery, KZG data availability sampling, adaptive replication, and commit–reveal storage audits.

## Mission Control

On Windows, double-click **start.bat** from the extracted repository. It starts FastAPI on port 8000 and Vite on port 5173, then opens the dashboard. The launcher uses the project or workspace Python environment. A fresh checkout needs Python 3.12 and Node.js 22.12+ with npm. An already running API is reused when it supports file uploads. Stop an older backend on port 8000 before launching the upgraded server.

For manual startup, follow [the FastAPI instructions](BACKEND.md), then run `npm install` and `npm run dev` from the repository root. Open [Mission Control](http://127.0.0.1:5173/).

1. Select **Static Collapse → Adaptive Heal** and observe **DATA LOST**.
2. Enable **Adaptive Redundancy Scaling** to recover the block. Inspect the surviving shards, audit events and stake changes.
3. Open **Browser Light Client**. Enable **Inject Malicious Tampered Shard** to see the browser-computed hash differ from the producer commitment.

The dashboard requests `POST /api/simulate?include_nodes=true` for all 100 node records. The original response remains the default. Browser receipts verify Merkle paths with Web Crypto. Upload a file to compare original and recovered bytes. Encrypted Blind Sampling applies AES-256-GCM before coding.

Run `npm run build`, `npm run check` and `npm test` to verify the TypeScript project. For the browser regression check, set `GHOSTCHAIN_PYTHON` to the backend Python executable and run `node scripts/check-dashboard.mjs` with Chrome installed. This starts isolated servers and exercises the presets, viewport layouts and hash checks.

## Architecture

| Path | Responsibility |
| --- | --- |
| `api/` | Vercel Node.js API functions (`/api/assist` and `/api/health`) |
| `apps/web/assist.ts` | Server-side AI proxy; provider secrets remain on the server |
| `packages/core/src/` | Erasure coding, commitments, sampling, simulation, and audits |
| `apps/web/src/` | React UI, network Worker, and independent WASM verifier Worker |
| `scripts/` | Fixture producer, benchmark configuration, and reproducible sweep |

See [BACKEND.md](BACKEND.md) for backend setup and deployment. Use `npm run experiment` to regenerate the seeded benchmark sweep, and `npm run zk:verify` to verify the bundled Groth16 proof.

The standalone TypeScript sweep and its published figures are historical simulation artifacts. Their modeled network timings are separate from the measured timings in Mission Control.
