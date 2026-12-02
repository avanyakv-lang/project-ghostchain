// Generated from the backend Pydantic models.

export interface Event {
  timestamp: string
  level: 'INFO' | 'ZK' | 'ADAPTIVE' | 'SLASH'
  node_id: number | null
  shard_id: number | null
  message: string
}

export interface Metrics {
  block_size_kb: number
  data_shards: 16
  total_shards: number
  shard_size_bytes: number
  replicas_per_shard: 2
  risk_score: number
  expansion_factor: number
  verified_shards: number
  block_recovered: boolean
  recovered_sha256: string | null
  sample_queries: number
  valid_samples: number
  das_confidence_pct: number
  storage_savings_pct: number
  full_node_bandwidth_kb: number
  das_bandwidth_kb: number
  zk_privacy_mode: boolean
  zk_proofs: Receipt[]
  zk_verification_ms: number | null
}

export interface Node {
  node_id: number
  status: 'online' | 'offline' | 'malicious'
  stake: number
  rewards: number
  slashed_amount: number
}

export interface Receipt {
  shard_id: number
  expected_commitment: string
  zk_public_key_hex: string
  zk_proof_hex: string
}

export interface Shard {
  shard_id: number
  type: 'data' | 'parity'
  status: 'available' | 'corrupted' | 'missing'
}

export interface Summary {
  online: number
  offline: number
  malicious: number
}

export interface NetworkSimulation {
  block_id: string
  metrics: Metrics
  shard_matrix: Shard[]
  nodes_summary: Summary
  node_leaderboard: Node[]
  audit_logs: Event[]
  nodes: Node[]
}

export interface Sample {
  shard_id: number
  shard_hex: string
  expected_commitment: string
  zk_proof_hex: string | null
  zk_public_key_hex: string | null
  simulated_tamper: boolean
}

export interface SampleResponse {
  block_id: string
  commitment_prefix_template: 'GHOSTCHAIN_KZG_SHARD_{shard_id}:'
  samples: Sample[]
}

export interface Settings {
  block_size_kb: number
  dropout_pct: number
  malicious_pct: number
  sample_queries: number
  adaptive_mode: boolean
  zk_privacy_mode: boolean
}
