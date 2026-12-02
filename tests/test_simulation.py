import hashlib
import json
import random
import socket
import threading
import time
from datetime import datetime
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import pytest
import reedsolo
import uvicorn
from jsonschema import Draft202012Validator

from backend import codec, proof
from backend.app import create_app
from backend.models import SampleResponse, Settings, Simulation
from backend.simulator import expansion, placement, simulate

ROOT = Path(__file__).resolve().parents[1]


@pytest.fixture(scope='module')
def api():
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        base = f'http://127.0.0.1:{sock.getsockname()[1]}'
        server = uvicorn.Server(uvicorn.Config(create_app(), log_level='error'))
        thread = threading.Thread(target=server.run, kwargs={'sockets': [sock]}, daemon=True)
        thread.start()
        try:
            deadline = time.monotonic() + 10
            while not server.started:
                assert thread.is_alive() and time.monotonic() < deadline, 'Server failed to start'
                time.sleep(0.01)

            def call(path, data=None, method=None, headers=None):
                req = Request(base + path, data=None if data is None else json.dumps(data).encode(),
                              method=method, headers={'Content-Type': 'application/json', **(headers or {})})
                try:
                    response = urlopen(req, timeout=10)
                except HTTPError as error:
                    response = error
                with response:
                    raw = response.read().decode()
                    body = json.loads(raw) if 'application/json' in response.headers.get('Content-Type', '') else raw
                    return response.status, body, response.headers

            yield call
        finally:
            server.should_exit = True
            thread.join(10)
            assert not thread.is_alive()


def test_health_and_startup(api):
    code, body, headers = api('/api/health', headers={'Origin': 'https://judge.example'})
    assert (code, body) == (200, {'status': 'online', 'nodes': 100})
    assert headers['Access-Control-Allow-Origin'] == '*'
    assert api('/api/sample-shards')[0] == 409


@pytest.mark.parametrize('path,method', [('/api/health', 'GET'), ('/api/simulate', 'POST'), ('/api/sample-shards', 'GET')])
def test_cors_preflight(api, path, method):
    code, _, headers = api(path, method='OPTIONS', headers={
        'Origin': 'https://judge.example', 'Access-Control-Request-Method': method,
        'Access-Control-Request-Headers': 'content-type'})
    assert code == 200 and headers['Access-Control-Allow-Origin'] == '*'


@pytest.mark.parametrize('n', [24, 32, 44, 56])
def test_codec_against_reedsolo(n):
    rng = random.Random(n)
    payload = rng.randbytes(32768)
    shards = codec.encode(payload, n)
    reference = reedsolo.RSCodec(n - 16, nsize=n)
    for column in [0, 17, 2047]:
        assert reference.encode(bytes(s[column] for s in shards[:16])) == bytes(s[column] for s in shards)
    for _ in range(8):
        ids = rng.sample(range(n), 16)
        assert codec.recover({i: shards[i] for i in ids}, n) == payload
    assert codec.recover(dict(enumerate(shards[:15])), n) is None


def test_byte_exact_at_40_percent_dropout():
    payload = random.Random(432).randbytes(128 * 1024)
    result, block = simulate(Settings(block_size_kb=128, dropout_pct=40), random.Random(7), payload)
    available = {s.shard_id: block.shards[s.shard_id] for s in result.shard_matrix if s.status == 'available'}
    assert any(i not in available for i in range(16))
    assert codec.recover(available, len(block.shards)) == payload
    assert result.metrics.block_recovered
    assert result.metrics.recovered_sha256 == result.block_id == hashlib.sha256(payload).hexdigest()


def test_heavy_stress_bounds_and_real_decode(api):
    ring = list(range(100))
    for phase in range(100):
        counts = [sum(any(node >= 75 for node in placement(ring, phase, i)) for i in range(n))
                  for n in (32, 56)]
        assert 11 <= counts[0] <= 12 and 20 <= counts[1] <= 21
    for adaptive, factor, result in [(False, 2, False), (True, 3.5, True)]:
        code, body, _ = api('/api/simulate', {'dropout_pct': 60, 'malicious_pct': 15, 'adaptive_mode': adaptive})
        m = body['metrics']
        assert code == 200 and m['expansion_factor'] == factor
        assert m['block_recovered'] is result
        assert m['recovered_sha256'] == (body['block_id'] if result else None)
        assert m['verified_shards'] == sum(s['status'] == 'available' for s in body['shard_matrix'])


@pytest.mark.parametrize('risk,factor', [(0, 1.5), (.20, 2), (.45, 2.75), (.70, 3.5)])
def test_adaptive_tiers(risk, factor):
    assert expansion(risk, True) == factor
    assert expansion(risk, False) == 2


def test_slashing_rewards_and_log(api):
    code, body, _ = api('/api/simulate', {'malicious_pct': 50, 'sample_queries': 30})
    assert code == 200
    assert any(s['status'] == 'corrupted' for s in body['shard_matrix'])
    board = body['node_leaderboard']
    assert len(board) == 10 and board == sorted(board, key=lambda n: (-n['slashed_amount'], -n['rewards'], n['node_id']))
    assert any(n['status'] == 'malicious' and n['slashed_amount'] >= 15 for n in board)
    for n in board:
        assert n['slashed_amount'] % 15 == 0 and n['stake'] == 100 - n['slashed_amount'] + n['rewards']
    logs = body['audit_logs']
    assert 12 <= len(logs) <= 20
    assert any(e['level'] == 'SLASH' and e['node_id'] is not None and e['shard_id'] is not None for e in logs)
    times = [datetime.fromisoformat(e['timestamp'].replace('Z', '+00:00')) for e in logs]
    assert times == sorted(times)
    _, good, _ = api('/api/simulate', {'sample_queries': 1})
    winner = good['node_leaderboard'][0]
    assert winner['rewards'] == 0.25 and winner['stake'] == 100.25


@pytest.mark.parametrize('drop,mal,size,q', [(0, 0, 32, 1), (0, 50, 512, 30), (85, 0, 511, 30), (85, 50, 512, 30)])
def test_boundaries_and_metrics(api, drop, mal, size, q):
    code, body, _ = api('/api/simulate', {'dropout_pct': drop, 'malicious_pct': mal,
        'block_size_kb': size, 'sample_queries': q, 'zk_privacy_mode': True})
    assert code == 200
    json.dumps(body, allow_nan=False)
    summary = body['nodes_summary']
    assert summary['offline'] == drop and summary['malicious'] == min(mal, 100 - drop)
    assert sum(summary.values()) == 100
    m = body['metrics']
    k, n, valid = m['data_shards'], m['total_shards'], m['valid_samples']
    assert m['full_node_bandwidth_kb'] == size
    assert m['das_bandwidth_kb'] == valid * (size / k + 96 / 1024)
    assert m['storage_savings_pct'] == pytest.approx(100 - 2 * n / k)
    assert m['das_confidence_pct'] == pytest.approx(100 * (1 - ((k - 1) / n) ** q) if valid == q else 0)
    assert len(m['zk_proofs']) == valid
    if (drop, mal) == (85, 50):
        assert valid == 0 and not m['block_recovered'] and m['zk_verification_ms'] == 0
    if (drop, mal) == (0, 0):
        assert valid == q and m['block_recovered'] and m['zk_verification_ms'] > 0


@pytest.mark.parametrize('privacy', [True, False])
def test_latest_samples_and_tamper(api, privacy):
    _, body, _ = api('/api/simulate', {'zk_privacy_mode': privacy})
    code, sampled, _ = api('/api/sample-shards?count=5&inject_tamper=true')
    assert code == 200 and sampled['block_id'] == body['block_id']
    assert sampled['commitment_prefix_template'] == 'GHOSTCHAIN_KZG_SHARD_{shard_id}:'
    assert len({s['shard_id'] for s in sampled['samples']}) == 5
    for idx, s in enumerate(sampled['samples']):
        i = s['shard_id']
        data = bytes.fromhex(s['shard_hex'])
        prefix = f'GHOSTCHAIN_KZG_SHARD_{i}:'.encode()
        actual = hashlib.sha256(prefix + data).hexdigest()
        assert s['simulated_tamper'] == (idx == 0) == (actual != s['expected_commitment'])
        if privacy:
            context = bytes.fromhex(body['block_id']) + bytes([i]) + bytes.fromhex(s['expected_commitment'])
            point, receipt = bytes.fromhex(s['zk_public_key_hex']), bytes.fromhex(s['zk_proof_hex'])
            assert proof.verify(context, point, receipt)
            assert not proof.verify(context + b'x', point, receipt)
            assert not proof.verify(context, point, bytes(64))
            assert (proof.base(proof.witness(data)) == point) == (idx != 0)
        else:
            assert s['zk_proof_hex'] is None and s['zk_public_key_hex'] is None
    _, clean, _ = api('/api/sample-shards?count=30')
    assert len(clean['samples']) == 30
    assert len({s['shard_id'] for s in clean['samples'][:24]}) == 24
    originals = {s['shard_id']: s['shard_hex'] for s in clean['samples']}
    original = b''.join(bytes.fromhex(originals[i]) for i in range(16))
    assert hashlib.sha256(original).hexdigest() == body['block_id']


@pytest.mark.parametrize('field,value', [('block_size_kb', 31), ('block_size_kb', 513), ('sample_queries', 0),
    ('sample_queries', 31), ('dropout_pct', -1), ('dropout_pct', 86), ('malicious_pct', 51)])
def test_invalid_inputs(api, field, value):
    assert api('/api/simulate', {field: value})[0] == 422


def test_schema_files_match_and_validate_live_responses(api):
    for model, name, path, payload in [
        (Simulation, 'simulate', '/api/simulate', {'zk_privacy_mode': True}),
        (SampleResponse, 'sample-shards', '/api/sample-shards', None),
    ]:
        schema = json.loads((ROOT / 'backend' / 'schemas' / (name + '.json')).read_text())
        assert schema == {'$schema': 'https://json-schema.org/draft/2020-12/schema',
                          **model.model_json_schema(mode='serialization')}
        Draft202012Validator.check_schema(schema)
        code, body, _ = api(path, payload)
        assert code == 200
        Draft202012Validator(schema).validate(body)
    assert api('/api/sample-shards?count=0')[0] == 422
