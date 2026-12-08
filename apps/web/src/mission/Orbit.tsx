import { useState } from 'react'
import { Orbit, Grid2X2 } from 'lucide-react'
import type { Shard } from './contract'
import type { DashboardRun } from './shared'
import { pad, PanelHead } from './shared'

const tau = Math.PI * 2
const colors = { online: '#23ddb0', offline: '#53657b', malicious: '#ff626e' }
const coords = (i: number) => {
  const inner = i < 40
  const a = (inner ? i / 40 : (i - 40) / 60) * tau - Math.PI / 2
  return {
    x: 250 + Math.cos(a) * (inner ? 105 : 164),
    y: 140 + Math.sin(a) * (inner ? 70 : 109),
  }
}

export function Globe() {
  // Orthographic graticule, rotated off-axis like a ground-station projection.
  const project = (lat: number, lon: number) => {
    const rad = Math.PI / 180,
      c = Math.cos(lat * rad),
      x = c * Math.sin(lon * rad),
      y = Math.sin(lat * rad)
    const z = c * Math.cos(lon * rad),
      tilt = 0.32
    return [
      247 + 138 * (x * Math.cos(tilt) - y * Math.sin(tilt)),
      139 - 138 * (y * Math.cos(tilt) + x * Math.sin(tilt)),
      z,
    ]
  }
  const lines: string[] = []
  for (let lat = -80; lat <= 80; lat += 10)
    lines.push(
      Array.from({ length: 61 }, (_, i) =>
        project(lat, i * 3 - 90)
          .slice(0, 2)
          .join(','),
      ).join(' '),
    )
  for (let lon = -90; lon <= 90; lon += 10)
    lines.push(
      Array.from({ length: 61 }, (_, i) =>
        project(i * 3 - 90, lon)
          .slice(0, 2)
          .join(','),
      ).join(' '),
    )
  return (
    <svg
      className="hero-globe"
      viewBox="0 0 500 175"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
    >
      <defs>
        <radialGradient id="globeFill" cx=".4" cy=".18" r=".89">
          <stop stopColor="#126770" stopOpacity=".40" />
          <stop offset=".78" stopColor="#102438" stopOpacity=".3" />
          <stop offset="1" stopColor="#090e1a" />
        </radialGradient>
      </defs>
      <g transform="rotate(-9 247 139)">
        <ellipse
          cx="246"
          cy="124"
          rx="212"
          ry="47"
          fill="none"
          stroke="#216072"
          strokeDasharray="3 6"
        />
        <circle
          cx="247"
          cy="139"
          r="138"
          fill="url(#globeFill)"
          stroke="#35838a"
        />
        {lines.map((l, i) => (
          <polyline
            key={i}
            points={l}
            fill="none"
            stroke="#368b91"
            strokeWidth=".62"
            opacity=".69"
          />
        ))}
        <ellipse
          cx="246"
          cy="127"
          rx="223"
          ry="48"
          fill="none"
          stroke="#41bfbb"
          strokeWidth=".9"
        />
        {[
          [65, 91],
          [436, 153],
          [176, 82],
        ].map(([x, y]) => (
          <g key={x}>
            <circle cx={x} cy={y} r="6" fill="#49e3d4" opacity=".14" />
            <circle cx={x} cy={y} r="2.1" fill="#77ffdf" />
          </g>
        ))}
      </g>
    </svg>
  )
}
export function Topology({ run }: { run: DashboardRun }) {
  const [hover, setHover] = useState<number | null>(null)
  // Aggregate slots on a legacy response have a status but no node identity.
  const points =
    run.nodes?.map((node) => ({
      slot: node.node_id,
      status: node.status,
      node,
    })) ??
    (['online', 'offline', 'malicious'] as const)
      .flatMap((status) =>
        Array.from({ length: run.nodes_summary[status] }, () => status),
      )
      .map((status, slot) => ({ slot, status, node: undefined }))
  const node = points.find((n) => n.slot === hover)?.node
  return (
    <section className="panel topology">
      <PanelHead
        icon={Orbit}
        title="Network topology"
        aside={
          <span className="live">
            <i />
            LIVE
          </span>
        }
      />
      <div className="radar">
        <span className="radar-label">
          {run.nodes ? 'ORBITAL VIEW' : 'AGGREGATE VIEW'}
        </span>
        <span className="radar-label right">
          {node ? 'N-' + pad(node.node_id) + ' / ' + node.status : '100 NODES'}
        </span>
        <svg
          viewBox="0 0 500 280"
          role="img"
          aria-label="100 storage nodes in two rings around the light client"
        >
          <defs>
            <radialGradient id="coreGlow">
              <stop stopColor="#16e4d0" stopOpacity=".19" />
              <stop offset="1" stopColor="#0a101b" stopOpacity="0" />
            </radialGradient>
            <linearGradient id="coreMetal" x2="1" y2="1">
              <stop stopColor="#398e90" />
              <stop offset="1" stopColor="#0c394c" />
            </linearGradient>
          </defs>
          <g fill="none" stroke="#243747" strokeWidth=".7">
            <path d="M22 140H478M250 12V267" strokeDasharray="2 5" />
            {[55, 105, 164, 181].map((r) => (
              <ellipse
                key={r}
                cx="250"
                cy="140"
                rx={r}
                ry={r * 0.665}
                strokeDasharray={r === 181 ? '2 6' : undefined}
              />
            ))}
          </g>
          <ellipse cx="250" cy="140" rx="140" ry="94" fill="url(#coreGlow)" />
          <g fill="none" strokeWidth=".75">
            {points
              .filter((n) => n.slot % 3 === 0)
              .map((n) => {
                const a = coords(n.slot),
                  b = coords(n.slot < 40 ? 40 + n.slot : n.slot % 40)
                return (
                  <path
                    key={n.slot}
                    d={
                      'M' +
                      a.x +
                      ' ' +
                      a.y +
                      ' L' +
                      b.x +
                      ' ' +
                      b.y +
                      (n.slot % 9 === 0 ? ' L250 140' : '')
                    }
                    stroke={colors[n.status]}
                    opacity={n.status === 'offline' ? 0.1 : 0.25}
                  />
                )
              })}
          </g>
          {points.map((n) => {
            const p = coords(n.slot)
            return (
              <g
                key={n.slot}
                data-node={n.node?.node_id}
                onMouseEnter={() => setHover(n.slot)}
                onMouseLeave={() => setHover(null)}
              >
                <title>
                  {n.node
                    ? 'Node ' +
                      n.slot +
                      ' · ' +
                      n.status +
                      ' · stake ' +
                      n.node.stake
                    : 'Storage slot · ' + n.status}
                </title>
                <circle
                  cx={p.x}
                  cy={p.y}
                  r="5"
                  fill={colors[n.status]}
                  opacity=".13"
                />
                <circle
                  cx={p.x}
                  cy={p.y}
                  r={hover === n.slot ? 4 : 2.6}
                  fill={colors[n.status]}
                />
              </g>
            )
          })}
          <g transform="translate(250 136)">
            <path
              d="M0 -28 24 -14 24 14 0 28 -24 14 -24 -14Z"
              fill="#0c242e"
              stroke="#31818c"
            />
            <path
              d="m0 -18 16 9v18L0 18l-16-9v-18z"
              fill="url(#coreMetal)"
              stroke="#61eee1"
            />
            <path d="m-16-9 16 9 16-9M0 0v18" fill="none" stroke="#8fffea" />
          </g>
          <rect x="201" y="170" width="98" height="17" rx="3" fill="#0a1520" />
          <text
            x="250"
            y="182"
            textAnchor="middle"
            fill="#81e7df"
            fontSize="8"
            letterSpacing="1.4"
          >
            LIGHT CLIENT
          </text>
        </svg>
      </div>
      <div className="node-legend">
        {(['online', 'offline', 'malicious'] as const).map((s) => (
          <span key={s}>
            <i style={{ background: colors[s] }} />
            <b>{run.nodes_summary[s]}</b> {s}
          </span>
        ))}
      </div>
    </section>
  )
}
export function Matrix({ run }: { run: DashboardRun }) {
  const [chosen, setChosen] = useState<Shard['shard_id'] | null>(null)
  const current = run.shard_matrix.find((s) => s.shard_id === chosen)
  const { verified_shards: surviving, data_shards: required, total_shards: total } = run.metrics
  const thresholdMet = surviving >= required
  return (
    <section className="panel matrix">
      <PanelHead
        icon={Grid2X2}
        title="Shard matrix"
        aside={<small>{run.metrics.total_shards} SHARDS</small>}
      />
      <div className={'recovery-gauge ' + (thresholdMet ? 'met' : 'short')}>
        <div className="recovery-label"><strong>{surviving} surviving</strong><span>{required} required / {total} total</span></div>
        <div className="recovery-track" role="meter" aria-label="Surviving rows"
          aria-valuemin={0} aria-valuemax={total} aria-valuenow={surviving}
          aria-valuetext={surviving + ' surviving, ' + required + ' required'}>
          <i className="recovery-fill" style={{ width: surviving / total * 100 + '%' }} />
          <i className="recovery-marker" style={{ left: required / total * 100 + '%' }} />
        </div>
      </div>
      {(['data', 'parity'] as const).map((type) => (
        <div className="tile-group" key={type}>
          <div className="micro">
            {type === 'data' ? 'ORIGINAL DATA' : 'PARITY'}{' '}
            <b>/ {run.shard_matrix.filter((s) => s.type === type).length}</b>
          </div>
          <div className="tiles">
            {run.shard_matrix
              .filter((s) => s.type === type)
              .map((s) => (
                <button
                  className={'tile ' + s.status + ' ' + s.type}
                  key={s.shard_id}
                  aria-pressed={chosen === s.shard_id}
                  title={
                    'Shard ' + s.shard_id + ' · ' + s.type + ' · ' + s.status
                  }
                  onClick={() => setChosen(s.shard_id)}
                >
                  {pad(s.shard_id)}
                </button>
              ))}
          </div>
        </div>
      ))}
      <div className="matrix-foot">
        {current ? (
          <span>
            Shard {pad(current.shard_id)} · {current.type} · {current.status}
          </span>
        ) : (
          <span>Inspect a shard</span>
        )}
        <div>
          <i className="green-dot" />
          Available <i className="red-dot" />
          Corrupted <i className="slate-dot" />
          Missing
        </div>
      </div>
    </section>
  )
}
