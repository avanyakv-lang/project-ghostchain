import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import type { NetworkSimulation } from './contract'

export type DashboardRun = Omit<NetworkSimulation, 'nodes'> &
  Partial<Pick<NetworkSimulation, 'nodes'>>

export const fmt = (n: number, digits = 1) =>
  n.toLocaleString('en-US', { maximumFractionDigits: digits })
export const formatKB = (value: number) => fmt(value, 2)
export const exactBytes = (kb: number) => fmt(kb * 1024, 0) + ' bytes'
export const pad = (n: number) => String(n).padStart(2, '0')
export function PanelHead({
  icon: Icon,
  title,
  aside,
}: {
  icon: LucideIcon
  title: string
  aside?: ReactNode
}) {
  return (
    <div className="panel-head">
      <h2>
        <Icon size={16} />
        {title}
      </h2>
      {aside}
    </div>
  )
}
export function Switch({
  label,
  on,
  change,
  tone = 'cyan',
}: {
  label: string
  on: boolean
  change: () => void
  tone?: string
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      className={'switch-row ' + tone}
      onClick={change}
    >
      <span>{label}</span>
      <span className={'switch ' + (on ? 'on' : '')}>
        <i />
      </span>
    </button>
  )
}
export async function json<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, { cache: 'no-store', ...init })
  if (response.status === 429) {
    const seconds = Number(response.headers.get('Retry-After'))
    throw new Error(seconds > 0
      ? 'Too many changes. Retry in ' + seconds + ' seconds.'
      : 'Too many changes. Wait a moment and retry.')
  }
  if (!response.ok)
    throw new Error(
      'API returned ' + response.status + ' for ' + path.split('?')[0],
    )
  return response.json()
}
