import { useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Activity,
  ArrowUpRight,
  Crosshair,
  Fingerprint,
  Layers3,
  LayoutDashboard,
  RotateCw,
  ShieldAlert,
  Zap,
} from 'lucide-react'

import './mission.css'
import type { Settings } from './contract'
import type { DashboardRun } from './shared'
import { Dashboard } from './Dashboard'
import { Globe } from './Orbit'
import { Verifier } from './Verifier'
import { json } from './shared'

const presets = [
  {
    label: 'Healthy Network',
    dropout_pct: 5,
    malicious_pct: 0,
    adaptive_mode: true,
    tone: 'emerald',
    icon: Activity,
  },
  {
    label: '50% Node Nuke',
    dropout_pct: 50,
    malicious_pct: 5,
    adaptive_mode: true,
    tone: 'amber',
    icon: Zap,
  },
  {
    label: 'Sybil Poisoning Attack',
    dropout_pct: 20,
    malicious_pct: 35,
    adaptive_mode: true,
    tone: 'red',
    icon: ShieldAlert,
  },
  {
    label: 'Static Collapse → Adaptive Heal',
    dropout_pct: 60,
    malicious_pct: 15,
    adaptive_mode: false,
    tone: 'violet',
    icon: RotateCw,
  },
] as const
const initial: Settings = {
  block_size_kb: 64,
  dropout_pct: 5,
  malicious_pct: 0,
  sample_queries: 5,
  adaptive_mode: true,
  zk_privacy_mode: true,
}
function App() {
  const [tab, setTab] = useState<'chaos' | 'client'>('chaos'),
    [settings, setSettings] = useState(initial)
  const [run, setRun] = useState<DashboardRun | null>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(true)
  const [health, setHealth] = useState<{
    status: string
    nodes: number
  } | null>(null)
  const [healthChecked, setHealthChecked] = useState(false)
  const requested = useRef(initial)
  const pending = useRef<Settings | null>(null),
    version = useRef(0),
    inflight = useRef(false),
    timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  // Serialize simulations: the sample endpoint references the last published block.
  const pump = useCallback(async () => {
    if (inflight.current || !pending.current) return
    inflight.current = true
    while (pending.current) {
      const next = pending.current,
        id = version.current
      pending.current = null
      try {
        const response = await json<DashboardRun>(
          '/api/simulate?include_nodes=true',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(next),
          },
        )
        if (version.current === id) {
          setRun(response)
          setError('')
          setBusy(false)
        }
      } catch (e) {
        if (version.current === id) {
          setError((e as Error).message)
          setBusy(false)
        }
      }
    }
    inflight.current = false
  }, [])
  const schedule = useCallback(
    (next: Settings, delay = 150) => {
      requested.current = next
      clearTimeout(timer.current)
      version.current++
      pending.current = null
      setSettings(next)
      setBusy(true)
      setError('')
      const send = () => {
        pending.current = next
        void pump()
      }
      if (delay) timer.current = setTimeout(send, delay)
      else send()
    },
    [pump],
  )
  useEffect(() => {
    const controller = new AbortController()
    let checking = false,
      online = false
    async function poll() {
      if (checking) return
      checking = true
      try {
        const h = await json<{ status: string; nodes: number }>('/api/health', {
          signal: controller.signal,
        })
        if (!controller.signal.aborted) {
          setHealth(h)
          setHealthChecked(true)
          if (!online && h.status === 'online') schedule(requested.current, 0)
          online = h.status === 'online'
        }
      } catch {
        online = false
        if (!controller.signal.aborted) {
          setHealth(null)
          setHealthChecked(true)
        }
      } finally {
        checking = false
      }
    }
    void poll()
    const t = setInterval(poll, 5000)
    return () => {
      controller.abort()
      clearInterval(t)
      clearTimeout(timer.current)
    }
  }, [schedule])
  const chaos = tab === 'chaos'
  return (
    <>
      <header className="topbar">
        <div className="navinner">
          <div className="brand">
            <img src="/ghostchain.svg" alt="" />
            <strong>GHOSTCHAIN</strong>
            <span>// DA PROTOCOL</span>
          </div>
          <nav aria-label="Dashboard views">
            <button
              className={chaos ? 'selected' : ''}
              aria-pressed={chaos}
              onClick={() => setTab('chaos')}
            >
              <LayoutDashboard size={15} />
              Chaos Control Center
            </button>
            <button
              aria-label="Browser Light Client (Zero-Hardware Verifier)"
              aria-pressed={!chaos}
              className={!chaos ? 'selected' : ''}
              onClick={() => setTab('client')}
            >
              <Fingerprint size={15} />
              Browser Light Client
            </button>
          </nav>
          <div
            className={
              'health ' + (health?.status === 'online' ? 'up' : 'down')
            }
            role="status"
          >
            <i />
            {health?.status === 'online'
              ? 'ONLINE · ' + health.nodes + ' NODES'
              : healthChecked
                ? 'API DISCONNECTED'
                : 'CONNECTING'}
          </div>
        </div>
      </header>
      <main>
        <section className="hero">
          <Globe />
          <div className="hero-content">
            <div className="eyebrow">
              <span className="tiny-line" />
              {chaos ? 'NETWORK OPERATIONS' : 'ZERO-HARDWARE VERIFIER'}
            </div>
            <h1>{chaos ? 'Chaos Control Center' : 'Browser Light Client'}</h1>
            <p>
              {chaos
                ? 'Inject faults, track shard availability, and verify network recovery.'
                : 'Verify sampled shard commitments locally with browser-native SHA-256.'}
            </p>
          </div>
          <div className="block-badge" title={run?.block_id}>
            <Layers3 size={12} />
            <span>BLOCK</span>
            <b>
              {run
                ? run.block_id.slice(0, 6) + '…' + run.block_id.slice(-4)
                : 'Awaiting block'}
            </b>
          </div>
        </section>
        <section className="preset-section">
          <div className="section-title">
            <Crosshair size={14} />
            <h2>Judge demo presets</h2>
            <span className="rule" />
          </div>
          <div className="presets">
            {presets.map(
              ({
                label,
                dropout_pct,
                malicious_pct,
                adaptive_mode,
                tone,
                icon: Icon,
              }) => {
                const active =
                  settings.dropout_pct === dropout_pct &&
                  settings.malicious_pct === malicious_pct &&
                  settings.adaptive_mode === adaptive_mode &&
                  settings.zk_privacy_mode
                return (
                  <button
                    key={label}
                    className={'preset ' + tone + (active ? ' active' : '')}
                    aria-pressed={active}
                    onClick={() =>
                      schedule(
                        {
                          ...settings,
                          dropout_pct,
                          malicious_pct,
                          adaptive_mode,
                          zk_privacy_mode: true,
                        },
                        0,
                      )
                    }
                  >
                    <span className="preset-icon">
                      <Icon size={18} />
                    </span>
                    <span>
                      <strong>{label}</strong>
                      <small>
                        {dropout_pct}% dropout <em>/</em> {malicious_pct}%
                        malicious
                      </small>
                    </span>
                    <ArrowUpRight className="preset-arrow" size={13} />
                  </button>
                )
              },
            )}
          </div>
        </section>
        {error && (
          <div role="alert" className="error-box">
            {error}{' '}
            <button onClick={() => schedule(settings, 0)}>
              Retry simulation
            </button>
          </div>
        )}
        {chaos ? (
          <Dashboard
            run={run}
            settings={settings}
            change={schedule}
            execute={() => schedule(settings, 0)}
            busy={busy}
          />
        ) : (
          <Verifier blockId={run?.block_id} pending={busy} />
        )}
      </main>
    </>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
