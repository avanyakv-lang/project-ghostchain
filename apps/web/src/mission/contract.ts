// Generated from the backend Pydantic models.

export interface Event {
  timestamp: string
  level: 'INFO' | 'ADAPTIVE' | 'SLASH'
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
  stored_cell_overhead: number
  verified_shards: number
  block_recovered: boolean
  recovered_sha256: string | null
  sample_queries: number
  valid_samples: number
  failed_samples: number
  das_confidence_pct: number
  storage_savings_pct: number
  traditional_full_node_kb: number
  ghostchain_light_client_kb: number
  zk_privacy_mode: boolean
  actual_downloaded_bytes: number
  merkle_verification_ms: number
  recovery_ms: number
  surviving_cells: number
  total_cells: number
  required_cells: number
}

export interface Node {
  node_id: number
  status: 'online' | 'offline' | 'malicious'
  stake: number
  rewards: number
  slashed_amount: number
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
  merkle_root: string
  original_sha256: string
  filename: string | null
  metrics: Metrics
  shard_matrix: Shard[]
  nodes_summary: Summary
  node_leaderboard: Node[]
  audit_logs: Event[]
  nodes: Node[]
}

export interface Sample {
  shard_id: number
  cell_index: number
  cell_hex: string
  merkle_proof: string[]
  simulated_tamper: boolean
}

export interface SampleResponse {
  block_id: string
  merkle_root: string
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
