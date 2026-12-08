# GHOSTCHAIN backend

## Run the local simulation API

From the repository root, use Python 3.12 and run the following in PowerShell.

```powershell
python -m venv .venv
.\.venv\Scripts\python -m pip install -r backend/requirements-test.txt
.\.venv\Scripts\python -m pytest -q
.\.venv\Scripts\python -m uvicorn backend.app:app --host 127.0.0.1 --port 8000
```

On macOS or Linux, use `python3 -m venv .venv` and substitute `.venv/bin/python` for the Windows interpreter path. For a runtime-only install use `backend/requirements.txt`. The service runs locally after dependency installation. Use one Uvicorn worker and one instance. Each process stores up to 50 session snapshots in memory, evicts the least recently used on overflow, and expires a snapshot 30 minutes after its most recent simulation or upload. The same-origin UI sends an HttpOnly session cookie. A restart clears all snapshots. The mission control frontend uses Vite to proxy the three simulation routes to port 8000. Append `?include_nodes=true` to the simulation request for a `nodes` array of all 100 Node records. The default response uses the base response schema linked below.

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

The FastAPI routes accept cross-origin browser requests. Missing simulation settings use the defaults in `/docs`. Invalid ranges return 422. Sampling before the first simulation returns 409. Each simulation starts a new block and stake ledger. The latest block in the caller’s session supplies sample cells. The sample endpoint optionally accepts block_id. File downloads require the session cookie and the matching block ID. Simulation and upload share a fixed-window limit of 10 requests per minute per validated session. New sessions have a separate per-client-address admission limit of 120 per minute, configurable via GHOSTCHAIN_NEW_SESSIONS_PER_MINUTE. Set GHOSTCHAIN_WRITES_PER_MINUTE to a positive integer to change it. HTTP 429 includes Retry-After in seconds. Behind a proxy, configure Uvicorn’s trusted proxy addresses for client IP attribution. Without trusted forwarding, callers can share a proxy IP bucket.

### Live coding, sampling and file recovery

- **Grid.** Each input becomes a padded 16 × 16 grid. Reed–Solomon adds a horizontal parity column and uses the configured vertical expansion for every column. The matrix groups cells by row. Storage faults affect complete rows, and any 16 verified rows recover the encoded payload. Reported expansion controls the row count. The horizontal parity column adds one cell per row. A 1.5× target stores 408 cells over 256 data cells, or 1.59× encoded-cell overhead before replication. The response reports the row target as expansion_factor and the actual grid ratio as stored_cell_overhead. The legacy storage_savings_pct wire field reports sampling bandwidth saved.
- **Commitment.** One SHA-256 Merkle root commits to the row-major cell grid. Leaves hash a zero byte, the four-byte big-endian cell index and cell bytes. Branches hash a one byte followed by the left and right digests. Odd levels duplicate the last digest. The browser pins the root from the simulation response and checks each returned path against it. Independent root authentication would require a separately trusted root source.
- **DAS.** One trusted simulator produces the root and draws cell indices uniformly with replacement across the whole grid. Missing rows count as failed queries and contribute zero downloaded bytes. The browser endpoint separately demonstrates path checks using available cells. A successful virtual transfer serializes the entire cell and proof record as UTF-8 JSON, counts its exact length, then deserializes and verifies it. The displayed light-client bandwidth is this byte count divided by 1,024. It excludes HTTP envelope and root acquisition. Empty replies transfer no cell record. Savings compare those bytes with the exact plaintext block length and may be negative on small files. Confidence measures the binomial tail at the unrecoverable boundary of 15 good rows, given the actual verified sample count. Host-side Merkle and recovery timings come from the performance counter.
- **Privacy.** The compatibility setting `zk_privacy_mode` enables AES-256-GCM. A fresh key stays inside each simulation call, which encodes the nonce and authenticated ciphertext and decrypts only after reconstruction. The key is discarded when the call returns. The session retains the recovered plaintext for download until expiry or replacement. Storage nodes receive encoded ciphertext. The sample API returns available cells and Merkle paths. This is an in-process simulation of separate roles.
- **Files.** Send `POST /api/upload-block` with `filename`, `data_base64`, and a `settings` object. The upload accepts nonempty files up to 524,288 bytes. `GET /api/recovered-file?block_id=...` returns the latest uploaded file only after decoding, optional decryption and byte-for-byte comparison. The response includes original and recovered SHA-256 digests in the simulation metadata, and the browser independently hashes both files.
- **Tamper demo.** The sample endpoint can flip one bit in the first returned cell while preserving its original path. The browser detects the mismatch against the previously received root.

## Existing browser demo services

GHOSTCHAIN provides same-origin Node.js API functions alongside the Vite app:

- `GET /api/health` returns a readiness response.
- `POST /api/assist` exposes the existing AI explain/generate service. Provider credentials remain server-side.

## Local development

Run `npm ci` and `npm run dev` as usual. Vite serves `/api/assist` locally. Set `GEMINI_API_KEY`, `OPENAI_API_KEY`, or `GROQ_API_KEY` in your local environment; optionally choose a provider with `GHOSTCHAIN_AI_PROVIDER=gemini|openai|groq`.

## Deploy on Vercel

Deploy the repository with the root Vercel configuration. The public AI endpoint returns 404. The loopback-only Vite handler supports local development and keeps provider keys server-side.

## Hosting session state

Use the same-origin Vercel API rewrites for browser sessions. The cookie remains HttpOnly and SameSite=Lax, and Secure is enforced on Render or with GHOSTCHAIN_SECURE_COOKIE=1 even when TLS terminates at a proxy. Direct browser calls across sites may omit the cookie.

Set GHOSTCHAIN_SESSION_DB to an absolute SQLite file path on a mounted persistent disk to retain sessions across process restarts. The parent directory must exist and be writable. Restrict access to the disk because recovered uploads can contain plaintext. GHOSTCHAIN_SESSION_CAPACITY sets the maximum entries (default 50). Sessions still expire after 30 minutes and evict least recently used entries at capacity. With no database path, the local demo keeps its in-memory behavior. Use one service instance and worker for the process-local rate limits. If a block has expired or been evicted, run the simulation again.
