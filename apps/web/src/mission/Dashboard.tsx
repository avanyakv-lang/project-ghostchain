import { useState } from 'react'
import type { CSSProperties } from 'react'
import {
  Activity,
  ArrowLeftRight,
  Boxes,
  ChartNoAxesColumn,
  Database,
  Fingerprint,
  ListOrdered,
  Play,
  Radio,
  ShieldCheck,
  SlidersHorizontal,
  Terminal,
} from 'lucide-react'
import {
  Bar,
  BarChart,
  Cell,
  ResponsiveContainer,
  XAxis,
  YAxis,
} from 'recharts'
import type { Metrics, Settings } from './contract'
import type { DashboardRun } from './shared'
import { exactBytes, fmt, formatKB, pad, PanelHead, Switch } from './shared'
import { Matrix, Topology } from './Orbit'

export function Kpis({ run }: { run: DashboardRun }) {
  const m = run.metrics
  // The original response includes the complete settlement in its last INFO event.
  const settlement = run.audit_logs
    .at(-1)
    ?.message.match(
      /^Settled [\d.]+ rewards and (\d+(?:\.\d+)?) slashed stake\.$/,
    )
  const slashed =
    run.nodes?.reduce((sum, node) => sum + node.slashed_amount, 0) ??
    (settlement ? Number(settlement[1]) : null)
  const items = [
    {
      label: 'Block status',
      icon: ShieldCheck,
      tone: m.block_recovered ? 'emerald' : 'red',
      value: m.block_recovered ? 'RECOVERED' : 'DATA LOST',
      detail: m.verified_shards + ' surviving / ' + m.data_shards + ' required',
      caption: m.block_recovered
        ? 'Reconstructed bytes matched the original SHA-256 hash.'
        : m.verified_shards < m.data_shards
          ? 'Too few rows survived to recover the block.'
          : 'The reconstructed bytes did not match the original.',
      meter: m.verified_shards / m.total_shards,
    },
    {
      label: 'DAS confidence',
      icon: Fingerprint,
      tone: 'cyan',
      value: fmt(m.das_confidence_pct, 2) + '%',
      detail: m.valid_samples + ' / ' + m.sample_queries + ' passed · ' + m.failed_samples + ' failed',
      caption: 'Confidence estimated from cell queries against the simulator root.',
      meter: m.das_confidence_pct / 100,
    },
    {
      label: 'Sampling bandwidth saved',
      icon: Database,
      tone: 'violet',
      value: fmt(m.storage_savings_pct, 2) + '%',
      detail:
        formatKB(m.ghostchain_light_client_kb) +
        ' KB light / ' +
        formatKB(m.traditional_full_node_kb) +
        ' KB full',
      caption: 'The light client samples cells instead of downloading the whole block.',
      meter: Math.max(0, m.storage_savings_pct / 100),
    },
    {
      label: 'Adaptive & security',
      icon: Boxes,
      tone: 'amber',
      value: fmt(m.expansion_factor, 2) + '× target',
      detail: fmt(m.stored_cell_overhead, 2) + '× encoded grid · ' + (slashed === null ? '—' : fmt(slashed)) + ' tokens slashed',
      caption: 'Actual overhead includes the parity column. Stake and slashing are illustrative.',
      meter: m.expansion_factor / 3.5,
    },
  ]
  return (
    <div className="kpis">
      {items.map(({ label, icon: Icon, tone, value, detail, caption, meter }, i) => (
        <section className={'kpi ' + tone} key={label}>
          <div className="kpi-label">
            <Icon size={15} />
            {label}
          </div>
          <div className="kpi-val">
            {i === 0 && <i className="pulse" />}
            {value}
            {i === 3 && (
              <span
                className={'zk-badge ' + (m.zk_privacy_mode ? 'enabled' : '')}
              >
                AES-GCM {m.zk_privacy_mode ? 'ACTIVE' : 'OFF'}
              </span>
            )}
          </div>
          <div className="kpi-detail" title={i === 3 ? "Illustrative rewards and slashes. Values are fixed for the demo." : i === 2
            ? exactBytes(m.ghostchain_light_client_kb) + ' light / ' + exactBytes(m.traditional_full_node_kb) + ' full'
            : undefined}>{detail}</div>
          <p className="kpi-caption">{caption}</p>
          <div className="kpi-meter">
            <i style={{ width: Math.min(100, 100 * meter) + '%' }} />
          </div>
        </section>
      ))}
    </div>
  )
}
const sliders = [
  {
    key: 'dropout_pct',
    label: 'Node dropout',
    unit: '%',
    min: 0,
    max: 85,
    tone: 'cyan',
  },
  {
    key: 'malicious_pct',
    label: 'Malicious nodes',
    unit: '%',
    min: 0,
    max: 50,
    tone: 'red',
  },
  {
    key: 'sample_queries',
    label: 'DAS sample queries',
    unit: '',
    min: 1,
    max: 30,
    tone: 'violet',
  },
  {
    key: 'block_size_kb',
    label: 'Block size',
    unit: ' KB',
    min: 32,
    max: 512,
    tone: 'cyan',
  },
] as const
export function Controls({
  settings,
  change,
  execute,
  busy,
}: {
  settings: Settings
  change: (s: Settings) => void
  execute: () => void
  busy: boolean
}) {
  return (
    <section className="panel controls">
      <PanelHead icon={SlidersHorizontal} title="Chaos injection" />
      <div className="control-body">
        {sliders.map(({ key, label, unit, min, max, tone }) => (
          <label key={key} className={'slider ' + tone}>
            <span>
              {label}
              <output>
                {settings[key]}
                {unit}
              </output>
            </span>
            <input
              aria-label={label}
              type="range"
              min={min}
              max={max}
              value={settings[key]}
              style={
                {
                  '--fill': ((settings[key] - min) / (max - min)) * 100 + '%',
                } as CSSProperties
              }
              onChange={(e) => change({ ...settings, [key]: +e.target.value })}
            />
            <small>
              <b>
                {min}
                {unit}
              </b>
              <b>
                {max}
                {unit}
              </b>
            </small>
          </label>
        ))}
        <div className="switches">
          <Switch
            label="Adaptive Redundancy Scaling"
            tone="amber"
            on={settings.adaptive_mode}
            change={() =>
              change({ ...settings, adaptive_mode: !settings.adaptive_mode })
            }
          />
          <Switch
            label="Encrypted Blind Sampling (AES-256-GCM)"
            on={settings.zk_privacy_mode}
            change={() =>
              change({
                ...settings,
                zk_privacy_mode: !settings.zk_privacy_mode,
              })
            }
          />
        </div>
        <button className="run" onClick={execute}>
          <Play size={14} fill="currentColor" />
          {busy ? 'Simulating…' : 'Run Chaos Simulation'}
        </button>
      </div>
    </section>
  )
}
function Bandwidth({ m }: { m: Metrics }) {
  const data = [
    { name: 'Full node', kb: m.traditional_full_node_kb },
    { name: 'Light client', kb: m.ghostchain_light_client_kb },
  ]
  return (
    <section className="panel">
      <PanelHead
        icon={ArrowLeftRight}
        title="Bandwidth comparison"
        aside={<small>KB</small>}
      />
      <div className="chart-wrap">
        <div className="chart-label">
          <span>Traditional full node</span>
          <b>{formatKB(data[0].kb)} KB</b>
        </div>
        <div
          className="chart-bars"
          aria-label={
            'Full node ' +
            formatKB(data[0].kb) +
            ' KB, light client ' +
            formatKB(data[1].kb) +
            ' KB'
          }
        >
          <ResponsiveContainer
            width="100%"
            height={44}
            initialDimension={{ width: 220, height: 44 }}
          >
            <BarChart
              data={data}
              layout="vertical"
              margin={{ top: 0, right: 0, bottom: 0, left: 0 }}
              barSize={9}
            >
              <XAxis
                type="number"
                hide
                domain={[0, Math.max(...data.map((d) => d.kb))]}
              />
              <YAxis type="category" dataKey="name" hide />
              <Bar
                dataKey="kb"
                radius={[1, 3, 3, 1]}
                background={{ fill: '#182339' }}
                isAnimationActive={false}
              >
                {data.map((d, i) => (
                  <Cell key={d.name} fill={i ? '#2cd4c2' : '#778aa8'} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
        <div className="chart-label">
          <span>GHOSTCHAIN light client</span>
          <b className="cyan-text">{formatKB(data[1].kb)} KB</b>
        </div>
      </div>
    </section>
  )
}
function Audit({ run }: { run: DashboardRun }) {
  const [filter, setFilter] = useState('ALL')
  const events = run.audit_logs.filter(
    (e) => filter === 'ALL' || e.level === filter,
  )
  return (
    <section className="panel audit">
      <PanelHead
        icon={Terminal}
        title="Live audit console"
        aside={
          <select
            aria-label="Audit severity"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          >
            {['ALL', 'SLASH', 'ADAPTIVE', 'INFO'].map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        }
      />
      <div className="log-scroll" tabIndex={0}>
        {events.length === 0 ? (
          <p className="empty">No {filter} events in this round.</p>
        ) : (
          events
            .slice()
            .reverse()
            .map((e, i) => (
              <div className={'event ' + e.level} key={i}>
                <div>
                  <time>
                    {new Date(e.timestamp).toISOString().slice(11, 19)}
                  </time>
                  <strong>{e.level}</strong>
                  {e.node_id !== null && <span>N-{pad(e.node_id)}</span>}
                  {e.shard_id !== null && <span>S-{pad(e.shard_id)}</span>}
                </div>
                <p>{e.message}</p>
              </div>
            ))
        )}
      </div>
    </section>
  )
}
function Leaderboard({ run }: { run: DashboardRun }) {
  return (
    <section className="panel economics">
      <PanelHead
        icon={ListOrdered}
        title="Node economics"
        aside={<small>TOP 10</small>}
      />
      <table>
        <thead>
          <tr>
            <th>Node</th>
            <th>Stake</th>
            <th>Reward</th>
            <th>Slashed</th>
          </tr>
        </thead>
        <tbody>
          {run.node_leaderboard.map((n) => (
            <tr key={n.node_id}>
              <td>
                <i className={n.status + ' dot'} title={n.status} />
                N-{pad(n.node_id)}
              </td>
              <td>
                <span>{n.stake.toFixed(2)}</span>
                <meter min={0} max={Math.max(100, n.stake)} value={n.stake} />
              </td>
              <td className="green-text">+{fmt(n.rewards, 2)}</td>
              <td className={n.slashed_amount ? 'red-text' : ''}>
                {n.slashed_amount ? '−' : ''}
                {n.slashed_amount}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}
export function Dashboard({
  run,
  settings,
  change,
  execute,
  busy,
}: {
  run: DashboardRun | null
  settings: Settings
  change: (s: Settings) => void
  execute: () => void
  busy: boolean
}) {
  return (
    <>
      {run && <Kpis run={run} />}
      <div className="command-grid">
        <div className="stack">
          <Controls {...{ settings, change, execute, busy }} />
          {run && (
            <section className="panel coding">
              <PanelHead icon={Activity} title="Coding profile" />
              <dl>
                {[
                  ['Scheme', 'Reed–Solomon'],
                  [
                    'Data / total shards',
                    run.metrics.data_shards + ' / ' + run.metrics.total_shards,
                  ],
                  [
                    'Shard payload',
                    formatKB(run.metrics.shard_size_bytes / 1024) + ' KB',
                  ],
                  ['Replicas per shard', run.metrics.replicas_per_shard],
                ].map(([k, v]) => (
                  <div key={k}>
                    <dt>{k}</dt>
                    <dd>{v}</dd>
                  </div>
                ))}
              </dl>
            </section>
          )}
        </div>
        {run ? (
          <>
            <div className="stack">
              <Topology run={run} />
              <Matrix run={run} />
            </div>
            <div className="stack">
              <Bandwidth m={run.metrics} />
              <Audit run={run} />
              <Leaderboard run={run} />
            </div>
          </>
        ) : (
          <div className="panel loading">
            <Radio />
            Awaiting simulation telemetry
          </div>
        )}
      </div>
    </>
  )
}
