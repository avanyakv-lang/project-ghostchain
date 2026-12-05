from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field

Hash = Annotated[str, Field(pattern=r'^[0-9a-f]{64}$')]
NodeId = Annotated[int, Field(ge=0, le=99)]
ShardId = Annotated[int, Field(ge=0, le=55)]
NodeStatus = Literal['online', 'offline', 'malicious']
ShardStatus = Literal['available', 'corrupted', 'missing']


class Model(BaseModel):
    model_config = ConfigDict(extra='forbid', allow_inf_nan=False, json_schema_serialization_defaults_required=True)


class Settings(Model):
    block_size_kb: int = Field(64, ge=32, le=512)
    dropout_pct: float = Field(0, ge=0, le=85)
    malicious_pct: float = Field(0, ge=0, le=50)
    sample_queries: int = Field(15, ge=1, le=30)
    adaptive_mode: bool = True
    zk_privacy_mode: bool = False


class Shard(Model):
    shard_id: ShardId
    type: Literal['data', 'parity']
    status: ShardStatus


class Summary(Model):
    online: int
    offline: int
    malicious: int


class Node(Model):
    node_id: NodeId
    status: NodeStatus
    stake: float = 100.0
    rewards: float = 0.0
    slashed_amount: float = 0.0


class Event(Model):
    timestamp: datetime
    level: Literal['INFO', 'ADAPTIVE', 'SLASH']
    node_id: NodeId | None
    shard_id: ShardId | None
    message: str


class Metrics(Model):
    block_size_kb: float
    data_shards: Literal[16]
    total_shards: int
    shard_size_bytes: int
    replicas_per_shard: Literal[2]
    risk_score: float
    expansion_factor: float
    stored_cell_overhead: float
    verified_shards: int
    block_recovered: bool
    recovered_sha256: Hash | None
    sample_queries: int
    valid_samples: int
    failed_samples: int
    das_confidence_pct: float
    storage_savings_pct: float
    traditional_full_node_kb: float
    ghostchain_light_client_kb: float
    zk_privacy_mode: bool
    actual_downloaded_bytes: int
    merkle_verification_ms: float
    recovery_ms: float
    surviving_cells: int
    total_cells: int
    required_cells: int


class Simulation(Model):
    block_id: Hash
    merkle_root: Hash
    original_sha256: Hash
    filename: str | None
    metrics: Metrics
    shard_matrix: list[Shard] = Field(min_length=24, max_length=56)
    nodes_summary: Summary
    node_leaderboard: list[Node] = Field(min_length=10, max_length=10)
    audit_logs: list[Event] = Field(min_length=12, max_length=20)


class NetworkSimulation(Simulation):
    nodes: list[Node] = Field(min_length=100, max_length=100)


class Sample(Model):
    shard_id: ShardId
    cell_index: int
    cell_hex: str
    merkle_proof: list[Hash]
    simulated_tamper: bool


class SampleResponse(Model):
    block_id: Hash
    merkle_root: Hash
    samples: list[Sample] = Field(max_length=30)
