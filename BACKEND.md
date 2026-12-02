# GHOSTCHAIN backend

## Run the local simulation API

From the repository root, use Python 3.12 and run the following in PowerShell.

```powershell
python -m venv .venv
.\.venv\Scripts\python -m pip install -r backend/requirements-test.txt
.\.venv\Scripts\python -m pytest -q
.\.venv\Scripts\python -m uvicorn backend.app:app --host 127.0.0.1 --port 8000
```

On macOS or Linux, use `python3 -m venv .venv` and substitute `.venv/bin/python` for the Windows interpreter path. For a runtime-only install use `backend/requirements.txt`. The service runs locally after dependency installation. Use one Uvicorn worker so all callers share the latest completed block. Its snapshot expires on restart. The mission control frontend uses Vite to proxy the three simulation routes to port 8000. Append `?include_nodes=true` to the simulation request for a `nodes` array of all 100 Node records. The default response uses the original schema.

Open [the interactive API](http://127.0.0.1:8000/docs) or run this comparison in a second PowerShell window.

```powershell
$api = 'http://127.0.0.1:8000/api'
Invoke-RestMethod "$api/health"
$settings = @{block_size_kb=64; dropout_pct=60; malicious_pct=15; sample_queries=5; adaptive_mode=$false; zk_privacy_mode=$true}
foreach ($adaptive in @($false, $true)) {
    $settings.adaptive_mode = $adaptive
    $run = Invoke-RestMethod "$api/simulate" -Method Post -ContentType 'application/json' -Body ($settings | ConvertTo-Json)
    $run.metrics | Select-Object expansion_factor, verified_shards, block_recovered
}
Invoke-RestMethod "$api/sample-shards?count=5&inject_tamper=true"
```

### Frontend contracts

| Route | Success response |
| --- | --- |
| GET /api/health | `{"status":"online","nodes":100}` |
| POST /api/simulate | [Complete response JSON Schema](backend/schemas/simulate.json) |
| GET /api/sample-shards | [Complete response JSON Schema](backend/schemas/sample-shards.json) |

All three FastAPI routes accept cross-origin browser requests. Missing simulation settings use the defaults in `/docs`. Invalid ranges return 422. Sampling before the first simulation returns 409. Each simulation starts a new block and stake ledger. The most recently published successful simulation supplies the producer snapshot for the sample endpoint, including when recovery on the storage network failed.

### Interpreting a round

- **Coding and commitments.** One KB is 1,024 bytes. Systematic Reed–Solomon coding over GF(256) splits the payload into 16 equal shards. The decoder accepts verified replicas only. `block_recovered` compares reconstructed bytes to the original payload. On success, `recovered_sha256` matches `block_id`. Commitment bytes are SHA-256 over the ASCII string `GHOSTCHAIN_KZG_SHARD_{shard_id}:` with the decimal ID substituted, followed by the raw bytes. All hex fields are lowercase without a prefix.
- **Placement and failures.** Node IDs are randomized on a 100-position ring. Offline and malicious nodes occupy adjacent fault regions. Percentages round to whole nodes. Offline nodes take precedence when the requested groups exceed 100. Each shard has two distinct replicas, spaced 12 positions apart. Successive primary positions advance by 37 from a random starting point. Correlated failures make the comparison repeatable while node identities and payloads change. A valid replica takes precedence in the shard matrix. A shard with only poisoned replies is corrupted. A shard with no replies is missing.
- **Scaling.** Risk is `(dropout_pct + 1.5 × malicious_pct) / 100`. Adaptive expansion starts at 1.5× and increases to 2×, 2.75× and 3.5× at risk values 0.20, 0.45 and 0.70. Static uses 2×. At 60/15, risk is 0.825. With 32 shards, 11–12 survive. With 56, 20–21 survive. Both counts follow from placement and verification.
- **Sampling.** The simulator draws independent uniform shard IDs with replacement. When all `q` queries pass, DAS confidence is `100 × (1 − (15/n)^q)`. This measures detection power against the best possible unrecoverable block, which has at most 15 good shards. A failed query sets confidence to zero, even when the full decoder recovers. Storage savings compare average per-node replica payload storage with one full block. DAS bandwidth counts returned shard payloads plus the 96 binary bytes of public key and proof on each successful private query. It excludes the full-network integrity scan, cached commitments and HTTP/JSON overhead.
- **Privacy mode.** Each successful private query includes a 64-byte randomized Schnorr proof and its 32-byte public point. The producer pins a point derived from a secret scalar computed from shard bytes. The proof establishes knowledge of that scalar under the pinned point and binds the block ID, shard ID and SHA-256 commitment. It supplies no node identity or shard bytes in the proof transcript. Checking the SHA-256 preimage still requires hashing the supplied bytes. The demo audit log identifies nodes for settlement. `zk_verification_ms` totals measured proof verification time, with zero for no proofs and null when disabled. The implementation and transcript encoding are in [proof.py](backend/proof.py) and [simulator.py](backend/simulator.py).
- **Settlement.** The scan immediately quarantines each poisoned replica and debits its provider 15 stake. Each verified DAS response credits its provider 0.25 stake. The leaderboard sorts by slashed amount descending, rewards descending, then node ID ascending. The bounded event log includes representative replica and query events plus settlement totals. Timestamps are UTC. Network-wide events have null node and shard IDs.
- **Sample endpoint.** The endpoint returns 1–30 producer samples, default 5. It draws distinct IDs until all shards have been used. Enabling tamper flips one bit in the first returned sample and preserves the published commitment, original proof claim, and stored block. Clients should recompute the hash before accepting a sample. Proof and public-key fields are null for a block produced with privacy mode off.

## Existing browser demo services

GHOSTCHAIN provides same-origin Node.js API functions alongside the Vite app:

- `GET /api/health` returns a readiness response.
- `POST /api/assist` exposes the existing AI explain/generate service. Provider credentials remain server-side.

## Local development

Run `npm ci` and `npm run dev` as usual. Vite serves `/api/assist` locally. Set `GEMINI_API_KEY`, `OPENAI_API_KEY`, or `GROQ_API_KEY` in your local environment; optionally choose a provider with `GHOSTCHAIN_AI_PROVIDER=gemini|openai|groq`.

## Deploy on Vercel

Deploy the repository using the existing `vercel.json` settings. Vercel discovers functions in `api/` alongside the Vite static output. Configure the provider key in **Settings → Environment Variables** and set `GHOSTCHAIN_ALLOW_REMOTE_AI=true` to enable AI requests from remote browsers. Optionally configure a provider or model. Redeploy after changing environment variables.

The AI endpoint keeps the local-only default. When remote access is enabled, it requires a same-origin `Origin` header matching the request host. This blocks cross-origin browser requests but is not a substitute for authentication or durable rate limiting; for a public deployment, use Vercel Firewall/rate limiting or put the endpoint behind authenticated access. Never expose provider credentials using `VITE_` variables.

## Verify

```sh
npm test
npm run check
npm run build
```
