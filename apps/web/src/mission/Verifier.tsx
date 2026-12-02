import { useEffect, useState } from 'react'
import {
  Fingerprint,
  ShieldAlert,
  ShieldCheck,
  ScanLine,
  FileKey2,
} from 'lucide-react'
import type { Sample, SampleResponse } from './contract'
import { fmt, json, pad, PanelHead, Switch } from './shared'

async function verifySample(sample: Sample, template: string) {
  if (!/^(?:[0-9a-f]{2})+$/.test(sample.shard_hex))
    throw new Error('Invalid shard byte encoding')
  const prefix = new TextEncoder().encode(
    template.replace('{shard_id}', String(sample.shard_id)),
  )
  const bytes = new Uint8Array(prefix.length + sample.shard_hex.length / 2)
  bytes.set(prefix)
  for (let i = 0; i < sample.shard_hex.length; i += 2)
    bytes[prefix.length + i / 2] = Number.parseInt(
      sample.shard_hex.slice(i, i + 2),
      16,
    )
  const start = performance.now()
  const digest = await window.crypto.subtle.digest('SHA-256', bytes)
  const computed = Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('')
  return {
    sample,
    computed,
    ms: performance.now() - start,
    valid: computed === sample.expected_commitment,
  }
}
type Check = Awaited<ReturnType<typeof verifySample>>
export function Verifier({
  blockId,
  pending,
}: {
  blockId: string | undefined
  pending: boolean
}) {
  const [count, setCount] = useState(5),
    [tamper, setTamper] = useState(false),
    [nonce, recheck] = useState(0)
  const [report, setReport] = useState<{
      key: string
      checks: Check[]
      block: string
    } | null>(null),
    [error, setError] = useState('')
  const key = [blockId, count, tamper, nonce].join('/')
  useEffect(() => {
    const controller = new AbortController()
    setError('')
    if (!blockId || pending) return
    async function run() {
      try {
        const r = await json<SampleResponse>(
          '/api/sample-shards?count=' + count + '&inject_tamper=' + tamper,
          { signal: controller.signal },
        )
        if (r.block_id !== blockId)
          throw new Error(
            'Another simulation published a newer block. Run a preset to synchronize.',
          )
        if (!window.crypto?.subtle)
          throw new Error(
            'Open this dashboard on localhost or HTTPS to enable Web Crypto.',
          )
        const checks: Check[] = []
        for (const sample of r.samples)
          checks.push(await verifySample(sample, r.commitment_prefix_template))
        if (!controller.signal.aborted)
          setReport({ key, checks, block: r.block_id })
      } catch (e) {
        if (!controller.signal.aborted) setError((e as Error).message)
      }
    }
    void run()
    return () => controller.abort()
  }, [key, pending, blockId, count, tamper])
  const checks = !pending && report?.key === key ? report.checks : null
  const valid = checks?.every((c) => c.valid)
  return (
    <div className="verifier-grid">
      <section className="panel verify-controls">
        <PanelHead icon={Fingerprint} title="Verification controls" />
        <div className="control-body">
          <label className="field-name">Sample count</label>
          <div className="selector">
            {[3, 5, 8].map((n) => (
              <button
                aria-pressed={n === count}
                onClick={() => setCount(n)}
                key={n}
              >
                {n}
              </button>
            ))}
          </div>
          <Switch
            label="Inject Malicious Tampered Shard"
            tone="red"
            on={tamper}
            change={() => setTamper(!tamper)}
          />
          <button
            className="run"
            disabled={!blockId || pending}
            onClick={() => recheck((n) => n + 1)}
          >
            <ScanLine size={16} />
            Verify shards
          </button>
        </div>
      </section>
      <div className="stack">
        {error ? (
          <div className="error-box" role="alert">
            {error}
          </div>
        ) : checks ? (
          <div
            className={'verify-banner ' + (valid ? 'emerald' : 'red')}
            role="status"
          >
            {valid ? <ShieldCheck /> : <ShieldAlert />}
            <div>
              <strong>
                {valid ? 'ALL SHARDS VERIFIED' : 'TAMPERING CAUGHT IN BROWSER'}
              </strong>
              <p>
                {checks.filter((c) => c.valid).length} / {checks.length}{' '}
                commitments matched ·{' '}
                {fmt(
                  checks.reduce((a, c) => a + c.ms, 0),
                  3,
                )}{' '}
                ms browser hashing
              </p>
            </div>
          </div>
        ) : (
          <div className="panel waiting" role="status">
            {blockId
              ? 'Verifying sampled bytes…'
              : 'Waiting for an active block…'}
          </div>
        )}
        {checks && (
          <section className="panel receipts">
            <PanelHead
              icon={FileKey2}
              title="Verification receipts"
              aside={<small>SHA-256</small>}
            />
            {checks.map(({ sample, computed, ms, valid }, i) => (
              <details key={key + i} open={i === 0}>
                <summary>
                  <span>Shard {pad(sample.shard_id)}</span>
                  <b className={valid ? 'green-text' : 'red-text'}>
                    {valid ? 'VALID' : 'MISMATCH'}
                  </b>
                  <small>{fmt(ms, 3)} ms</small>
                </summary>
                <dl>
                  {[
                    ['Expected commitment', sample.expected_commitment],
                    ['Browser SHA-256', computed],
                    [
                      'Producer ZK proof · Schnorr',
                      sample.zk_proof_hex ?? 'Privacy mode off',
                    ],
                    ['Producer public key', sample.zk_public_key_hex ?? '—'],
                    ['Injected tamper', String(sample.simulated_tamper)],
                  ].map(([k, v]) => (
                    <div key={k}>
                      <dt>{k}</dt>
                      <dd>{v}</dd>
                    </div>
                  ))}
                </dl>
              </details>
            ))}
          </section>
        )}
      </div>
    </div>
  )
}
