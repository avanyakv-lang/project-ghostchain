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

function ReceiptHash({ label, value }: { label: string; value: string }) {
  const [feedback, setFeedback] = useState('')
  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
      setFeedback('Copied')
    } catch {
      setFeedback('Copy unavailable')
    }
  }
  return (
    <div className="receipt-hash">
      <dt>{label}</dt>
      <dd title={value} data-short={'0x' + value.slice(0, 8) + '…' + value.slice(-8)}>{value}</dd>
      <button type="button" onClick={() => void copy()} aria-label={'Copy ' + label.toLowerCase()}>Copy</button>
      <span role="status">{feedback}</span>
    </div>
  )
}

function fromHex(hex: string) {
  if (!/^(?:[0-9a-f]{2})+$/.test(hex)) throw new Error('Invalid proof encoding')
  return Uint8Array.from(hex.match(/../g)!, (byte) => Number.parseInt(byte, 16))
}

async function verifySample(sample: Sample, root: string) {
  const cell = fromHex(sample.cell_hex)
  let index = sample.cell_index
  const leaf = new Uint8Array(5 + cell.length)
  new DataView(leaf.buffer).setUint32(1, index)
  leaf.set(cell, 5)
  const start = performance.now()
  const sha = async (bytes: Uint8Array<ArrayBuffer>) =>
    new Uint8Array(await window.crypto.subtle.digest('SHA-256', bytes))
  let digest = await sha(leaf)
  for (const hex of sample.merkle_proof) {
    const sibling = fromHex(hex)
    if (sibling.length !== 32) throw new Error('Invalid Merkle sibling length')
    const branch = new Uint8Array(65)
    branch[0] = 1
    branch.set(index % 2 ? sibling : digest, 1)
    branch.set(index % 2 ? digest : sibling, 33)
    digest = await sha(branch)
    index = Math.floor(index / 2)
  }
  const computed = Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('')
  return { sample, computed, ms: performance.now() - start, valid: computed === root }
}
type Check = Awaited<ReturnType<typeof verifySample>>
export function Verifier({
  blockId,
  merkleRoot,
  pending,
}: {
  blockId: string | undefined
  merkleRoot: string | undefined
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
  const key = [blockId, merkleRoot, count, tamper, nonce].join('/')
  useEffect(() => {
    const controller = new AbortController()
    setError('')
    if (!blockId || !merkleRoot || pending) return
    async function run() {
      try {
        const r = await json<SampleResponse>(
          '/api/sample-shards?count=' + count + '&inject_tamper=' + tamper + '&block_id=' + encodeURIComponent(blockId!),
          { signal: controller.signal },
        )
        if (r.block_id !== blockId || r.merkle_root !== merkleRoot)
          throw new Error(
            'Another simulation published a newer block. Run a preset to synchronize.',
          )
        if (!window.crypto?.subtle)
          throw new Error(
            'Open this dashboard on localhost or HTTPS to enable Web Crypto.',
          )
        if (!r.samples.length) throw new Error('No verified cells available on the network.')
        const checks: Check[] = []
        for (const sample of r.samples)
          checks.push(await verifySample(sample, merkleRoot!))
        if (!controller.signal.aborted)
          setReport({ key, checks, block: r.block_id })
      } catch (e) {
        if (!controller.signal.aborted) setError((e as Error).message)
      }
    }
    void run()
    return () => controller.abort()
  }, [key, pending, blockId, merkleRoot, count, tamper])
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
                {valid ? 'MERKLE PATHS VALID' : 'TAMPERING CAUGHT IN BROWSER'}
              </strong>
              <p>
                {checks.filter((c) => c.valid).length} of {checks.length}{' '}
                Merkle paths match the server-supplied root ·{' '}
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
                  <span>Cell {pad(sample.cell_index)}</span>
                  <b className={valid ? 'green-text' : 'red-text'}>
                    {valid ? 'VALID' : 'MISMATCH'}
                  </b>
                  <small>{fmt(ms, 3)} ms</small>
                </summary>
                <dl>
                  <ReceiptHash label="Committed Merkle root" value={merkleRoot ?? ''} />
                  <ReceiptHash label="Browser-computed root" value={computed} />
                  <div>
                    <dt>Merkle siblings</dt>
                    <dd title={sample.merkle_proof.join('\n')}>{sample.merkle_proof.length} hashes</dd>
                  </div>
                  <div><dt>Injected tamper</dt><dd>{String(sample.simulated_tamper)}</dd></div>
                </dl>
              </details>
            ))}
          </section>
        )}
      </div>
    </div>
  )
}
