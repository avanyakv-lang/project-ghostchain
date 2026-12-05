import type { AuditEvent } from '../core/audit.ts'
import type { Opening } from '../core/commit.ts'
import type { Controls } from '../core/model.ts'
import type { Node, RoundMetrics } from '../core/sim.ts'

export interface Snapshot {
  seed: number
  height: number
  round: number
  controls: Controls
  blockId: string
  sourceBytes?: number
  nodes: Node[]
  adaptive: RoundMetrics
  baseline: RoundMetrics
  byteVerified: boolean
  ledger: number[]
  audits: AuditEvent[]
}

export type NetworkRequest =
  | { kind: 'tick', controls: Controls }
  | { kind: 'publish', controls: Controls, input?: Uint8Array }
  | { kind: 'reset', controls: Controls, seed: number }
  | { kind: 'audit' }
  | { kind: 'openings', indices: number[], fixture?: boolean }

export interface OpeningPacket {
  height: number
  blockId: string
  commitments: Uint8Array[]
  openings: Opening[]
}

export type VerifyRequest =
  | { kind: 'warmup' }
  | { kind: 'verify', commitments: Uint8Array[], openings: Opening[] }

export interface VerifyResult {
  accepted: boolean[]
  ms: number
}

export interface WorkerMessage<T> {
  id: number
  request: T
}

export interface WorkerReply {
  id: number
  value?: unknown
  error?: string
}
