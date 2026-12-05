# GHOSTCHAIN

GHOSTCHAIN is a coded-storage simulator demonstrating real file recovery, data availability sampling with Merkle path checks, and adaptive redundancy.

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

- **Reed–Solomon.** The backend divides the actual payload into a 16 × 16 data grid, then stores one horizontal parity cell per row, allowing that row to tolerate one missing cell. Vertical parity provides recovery across missing rows. A 1.5× row expansion target stores a 24 × 17 grid over 16 × 16 payload cells, or about 1.59× encoded-cell overhead before replication. Recovery reconstructs the payload, checks it byte for byte, and reports original and reconstructed SHA-256 hashes. Blind sampling applies AES-256-GCM before encoding and authenticates the decrypted result after reconstruction.
- **Merkle proofs.** SHA-256 commits to every indexed data and parity cell. The browser uses Web Crypto to hash received bytes and sibling paths against the root supplied by the same simulator. The browser does not independently authenticate that root.
- **DAS confidence.** For a recovered block with verified samples, confidence is one minus the binomial probability of seeing at least that many verified samples at the unrecoverable boundary of 15 good rows.
- **Bandwidth and savings.** The light client counts the actual serialized cell and proof records, while the full-node figure is the original payload length. Both divide byte counts by 1,024. Sampling bandwidth saved is `(1 − light KB / full KB) × 100`. The chart and subtitle round KB to two decimal places. The subtitle tooltip retains exact byte counts, and the percentage uses those exact counts before rounding to two decimal places. HTTP framing is outside this measurement.

### Verification

With Python and Node on PATH, run these commands from the repository root.

```
python -m pip install -r backend/requirements-test.txt
python -m pytest -q
npm ci
npm run check
npm test
npm run build
npm run rehearse
```

The rehearsal requires Chrome. Set GHOSTCHAIN_PYTHON to the backend interpreter if it is outside the active environment. The rehearsal starts local servers and saves screenshots to reports/rehearsal. Against an existing deployment, set GHOSTCHAIN_REHEARSAL_URL and configure a higher write limit on a dedicated rehearsal instance.

## Architecture

Mission Control lives in `apps/web/src/mission/` and talks to the FastAPI simulation in `backend/`. The historical browser experiments, including the standalone Groth16 check, live in [the archive](archive/README.md).

## Threat model

The demo models storage nodes that can go offline, withhold or corrupt cells. In blind mode those nodes see ciphertext cells and cell sizes. The simulator sees the input and generates a fresh AES-256-GCM key inside each simulation. It uses that key to decrypt the reconstruction and discards it when the simulation returns. The session retains the latest recovered result for download. The browser trusts the simulator to publish the right root and draw the reported samples. Merkle path checks detect bytes that do not match that root. The demo offers no protection against a malicious simulator operator or traffic analysis, and it does not implement production key management.

## Illustrative economics

The dashboard applies fixed reward and slashing amounts to illustrate the consequences of serving valid or corrupted cells. These amounts do not establish an incentive-compatible equilibrium. The archived audit combines the commitment and nonce in one event and does not model the timing of a production commit–reveal protocol.
