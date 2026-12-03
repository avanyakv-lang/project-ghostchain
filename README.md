# GHOSTCHAIN

GHOSTCHAIN is a coded-storage simulator demonstrating real file recovery, Merkle-verified data availability sampling, and adaptive redundancy.

## Mission Control

On Windows, double-click **start.bat** from the extracted repository. It starts FastAPI on port 8000 and Vite on port 5173, then opens the dashboard. The launcher uses the project or workspace Python environment. A fresh checkout needs Python 3.12 and Node.js 22.12+ with npm. An already running API is reused when it supports file uploads. Stop an older backend on port 8000 before launching the upgraded server. If port 5173 is occupied, set `GHOSTCHAIN_WEB_PORT` to a free port before starting the launcher.

For manual startup, follow [the FastAPI instructions](BACKEND.md), then run `npm install` and `npm run dev` from the repository root. Open [Mission Control](http://127.0.0.1:5173/).

### Judge demo presets

| Preset | Dropout | Malicious nodes | Adaptive scaling |
| --- | ---: | ---: | --- |
| Healthy Network | 5% | 0% | On |
| 50% Node Nuke | 50% | 5% | On |
| Sybil Poisoning Attack | 20% | 35% | On |
| Static Collapse → Adaptive Heal | 60% | 15% | Off |

Each preset enables Encrypted Blind Sampling. Healthy Network also resets the sample count to 15. For the recovery demo, select **Static Collapse → Adaptive Heal**, observe **DATA LOST**, and turn on **Adaptive Redundancy Scaling**. For the file demo, upload a TXT or PNG up to 512 KB, set dropout to 40% and malicious nodes to 0%, then download the verified reconstruction. In **Browser Light Client**, switch on **Inject Malicious Tampered Shard** to compare the committed and browser-computed roots.

### What the dashboard verifies

- **Reed–Solomon.** The backend divides the actual payload into a 16 × 16 data grid, then encodes parity across rows and columns. Recovery reconstructs the payload, checks it byte for byte, and reports original and reconstructed SHA-256 hashes. Blind sampling applies AES-256-GCM before encoding and authenticates the decrypted result after reconstruction.
- **Merkle proofs.** SHA-256 commits to every indexed data and parity cell. The browser uses Web Crypto to hash the received bytes and sibling path against the root from the simulation response.
- **DAS confidence.** For a recovered block with verified samples, confidence is one minus the binomial probability of seeing at least that many verified samples at the unrecoverable boundary of 15 good rows.
- **Bandwidth and savings.** The light client counts the actual serialized cell and proof records, while the full-node figure is the original payload length. Both divide byte counts by 1,024. Storage saved is `(1 − light KB / full KB) × 100`. The subtitle shows the exact KB values and the percentage rounds to two decimal places. HTTP framing is outside this measurement.

### Verification

Run `python -m pytest -q` with the backend test requirements installed. Run `npm run build`, `npm run check` and `npm test` for the frontend and TypeScript suite. Set `GHOSTCHAIN_PYTHON` to the backend Python executable if it is outside the active environment, then run `npm run rehearse` with Chrome installed. The rehearsal starts local servers and saves screenshots to `reports/rehearsal`. Set `GHOSTCHAIN_REHEARSAL_URL=http://127.0.0.1:5173/` to rehearse against a dashboard launched with `start.bat`.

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
