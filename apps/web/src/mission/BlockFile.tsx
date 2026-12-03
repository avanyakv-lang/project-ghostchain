import { useEffect, useState } from 'react'
import type { DashboardRun } from './shared'

function Preview({ file, name }: { file: Blob; name: string }) {
  const [url, setUrl] = useState('')
  const [text, setText] = useState('')
  const image = /\.(png|jpe?g|gif|webp)$/i.test(name)
  useEffect(() => {
    const objectUrl = URL.createObjectURL(file)
    let active = true
    setUrl(objectUrl)
    setText('')
    if (/\.(txt|json)$/i.test(name))
      void file.slice(0, 2048).text().then((value) => { if (active) setText(value) })
    return () => { active = false; URL.revokeObjectURL(objectUrl) }
  }, [file, name])
  return <div>
    {url && <a href={url} download={name}>Download {name}</a>}
    {image && url && <div><img src={url} alt={name} style={{ maxWidth: '100%', maxHeight: 160 }} /></div>}
    {text && <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{text}</pre>}
  </div>
}

export function BlockFile({ file, run, select }: {
  file: File | null
  run: DashboardRun | null
  select: (file: File | null) => Promise<void>
}) {
  const [recovered, setRecovered] = useState<{ run: DashboardRun; blob: Blob } | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    setError('')
    if (!file || !run?.filename || !run.metrics.block_recovered) return
    const controller = new AbortController()
    async function load() {
      try {
        const response = await fetch('/api/recovered-file?block_id=' + run!.block_id, { signal: controller.signal })
        if (!response.ok) throw new Error('Recovered file is unavailable')
        const blob = await response.blob()
        const digest = async (value: Blob) => Array.from(
          new Uint8Array(await crypto.subtle.digest('SHA-256', await value.arrayBuffer())),
          (byte) => byte.toString(16).padStart(2, '0'),
        ).join('')
        const [original, reconstructed] = await Promise.all([digest(file!), digest(blob)])
        if (original !== reconstructed || original !== run!.original_sha256)
          throw new Error('File hashes differ')
        if (!controller.signal.aborted) setRecovered({ run: run!, blob: blob.slice(0, blob.size, file!.type) })
      } catch (e) {
        if (!controller.signal.aborted) setError((e as Error).message)
      }
    }
    void load()
    return () => controller.abort()
  }, [file, run])
  return <section className="panel control-body" style={{ marginBottom: 16 }}>
    <label>Upload Real File as Block <input type="file" onChange={(event) => {
      const selected = event.currentTarget.files?.[0]
      if (selected) void select(selected)
      event.currentTarget.value = ''
    }} /></label>
    {file && <>
      <button onClick={() => void select(null)}>Use generated block</button>
      <h2>Original vs. Reconstructed File</h2>
      <Preview file={file} name={file.name} />
      {run?.filename && <p style={{ overflowWrap: 'anywhere' }}>Original SHA-256 <code>{run.original_sha256}</code></p>}
      {error ? <p role="alert">{error}</p> : run?.filename ? (
        !run.metrics.block_recovered ? <p className="red-text">DATA LOST · file unrecoverable</p> :
        recovered && recovered.run === run ? <>
          <p className="green-text" style={{ overflowWrap: 'anywhere' }}>Reconstructed SHA-256 verified <code>{run.metrics.recovered_sha256}</code></p>
          <Preview file={recovered.blob} name={'recovered-' + file.name} />
        </> : <p>Checking reconstructed bytes…</p>
      ) : <p>Running file recovery…</p>}
    </>}
  </section>
}
