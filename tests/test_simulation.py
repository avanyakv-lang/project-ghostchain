import base64
import hashlib
import json
import math
import random
import socket
import threading
import time
from contextlib import contextmanager
from http.cookiejar import CookieJar
from datetime import datetime
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import HTTPCookieProcessor, Request, build_opener

import pytest
import reedsolo
import uvicorn
from jsonschema import Draft202012Validator

from backend import codec, merkle
from backend.app import create_app
from backend.models import SampleResponse, Settings, Simulation
from backend.simulator import expansion, placement, simulate

ROOT = Path(__file__).resolve().parents[1]


@contextmanager
def serve(application):
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        base = f'http://127.0.0.1:{sock.getsockname()[1]}'
        server = uvicorn.Server(uvicorn.Config(application, log_level='error'))
        thread = threading.Thread(target=server.run, kwargs={'sockets': [sock]}, daemon=True)
        thread.start()
        try:
            deadline = time.monotonic() + 10
            while not server.started:
                assert thread.is_alive() and time.monotonic() < deadline, 'Server failed to start'
                time.sleep(0.01)

            cookies = CookieJar()

            def call(path, data=None, method=None, headers=None, jar=cookies):
                req = Request(base + path, data=None if data is None else json.dumps(data).encode(),
                              method=method, headers={'Content-Type': 'application/json', **(headers or {})})
                try:
                    response = build_opener(HTTPCookieProcessor(jar)).open(req, timeout=10)
                except HTTPError as error:
                    response = error
                with response:
                    raw = response.read()
                    body = json.loads(raw) if 'application/json' in response.headers.get('Content-Type', '') else raw if 'application/octet-stream' in response.headers.get('Content-Type', '') else raw.decode()
                    return response.status, body, response.headers

            yield call
        finally:
            server.should_exit = True
            thread.join(10)
            assert not thread.is_alive()


@pytest.fixture(scope='module')
def api():
    with serve(create_app(write_limit=200)) as call:
        yield call


def test_health_and_startup(api):
    code, body, headers = api('/api/health', headers={'Origin': 'https://project-ghostchain.vercel.app'})
    assert (code, body) == (200, {'status': 'online', 'nodes': 100})
    assert headers['Access-Control-Allow-Origin'] == 'https://project-ghostchain.vercel.app'
    assert api('/api/sample-shards')[0] == 409


@pytest.mark.parametrize('path,method', [('/api/health', 'GET'), ('/api/simulate', 'POST'), ('/api/sample-shards', 'GET')])
@pytest.mark.parametrize('origin', ['https://project-ghostchain.vercel.app',
                                    'https://project-ghostchain-git-main-team.vercel.app',
                                    'http://localhost:5173', 'http://127.0.0.1:53173',
                                    'http://[::1]:5173'])
def test_cors_preflight(api, path, method, origin):
    code, _, headers = api(path, method='OPTIONS', headers={
        'Origin': origin, 'Access-Control-Request-Method': method,
        'Access-Control-Request-Headers': 'content-type'})
    assert code == 200 and headers['Access-Control-Allow-Origin'] == origin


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


def test_grid_repairs_erasures_along_both_axes():
    payload = random.Random(7).randbytes(32771)
    grid = codec.encode_grid(payload, 24)
    surviving = {i: (None, *cells[1:]) for i, cells in enumerate(grid) if i >= 8}
    assert codec.recover_grid(surviving, len(grid), len(payload)) == payload


def test_byte_exact_at_40_percent_dropout():
    payload = bytes(range(256)) * 512 + b'odd'
    result, block = simulate(Settings(dropout_pct=40), random.Random(7), payload)
    assert len(block.available) < result.metrics.total_shards
    assert block.recovered == payload
    assert result.metrics.block_recovered
    assert result.metrics.recovered_sha256 == result.original_sha256 == hashlib.sha256(payload).hexdigest()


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
        assert m['recovered_sha256'] == (body['original_sha256'] if result else None)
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
    assert m['traditional_full_node_kb'] == size
    assert m['ghostchain_light_client_kb'] == m['actual_downloaded_bytes'] / 1024
    assert m['storage_savings_pct'] == 100 * (1 - m['actual_downloaded_bytes'] / (size * 1024))
    boundary = (k - 1) / n
    tail = sum(math.comb(q, i) * boundary**i * (1 - boundary)**(q - i) for i in range(valid, q + 1))
    assert m['das_confidence_pct'] == pytest.approx(100 * (1 - tail) if valid and m['block_recovered'] else 0)
    assert m['merkle_verification_ms'] >= 0 and m['recovery_ms'] >= 0


def test_measured_transfer_size():
    sizes = []
    for queries in (1, 15, 30):
        m, block = simulate(Settings(sample_queries=queries), random.Random(12), b'a' * 65536)
        expected = len(block.sample(0, block.available[0][0]).model_dump_json().encode())
        assert m.metrics.valid_samples == queries
        assert m.metrics.actual_downloaded_bytes >= expected * queries
        sizes.append((m.metrics.actual_downloaded_bytes, m.metrics.storage_savings_pct))
    assert sizes[0][0] < sizes[1][0] < sizes[2][0]
    assert sizes[0][1] > sizes[1][1] > sizes[2][1]


def test_partial_samples_keep_high_confidence():
    settings = Settings(dropout_pct=40, sample_queries=29)
    runs = (simulate(settings, random.Random(seed), b'a' * 32768)[0].metrics for seed in range(100))
    metrics = next(m for m in runs if m.valid_samples == 24)
    assert metrics.block_recovered
    assert 99.9 < metrics.das_confidence_pct <= 100


@pytest.mark.parametrize('privacy', [True, False])
def test_uploaded_binary_merkle_and_recovery(api, privacy, tmp_path):
    path = tmp_path / 'demo-poster.png'
    path.write_bytes((ROOT / 'apps/web/public/project/demo-poster.png').read_bytes())
    payload = path.read_bytes()
    request = {'filename': path.name, 'data_base64': base64.b64encode(payload).decode(),
               'settings': {'dropout_pct': 40, 'zk_privacy_mode': privacy}}
    status, run, _ = api('/api/upload-block', request)
    assert status == 200 and run['metrics']['block_recovered']
    assert run['original_sha256'] == run['metrics']['recovered_sha256'] == hashlib.sha256(payload).hexdigest()
    assert api('/api/recovered-file?block_id=' + run['block_id'])[1] == payload
    _, response, _ = api('/api/sample-shards?count=5&inject_tamper=true')
    for i, sample in enumerate(response['samples']):
        assert merkle.verify(bytes.fromhex(run['merkle_root']), sample['cell_index'],
                             bytes.fromhex(sample['cell_hex']),
                             [bytes.fromhex(x) for x in sample['merkle_proof']]) == (i != 0)
    _, block = simulate(Settings(zk_privacy_mode=privacy), random.Random(7), payload)
    encoded = b''.join(cell for row in range(16) for cell in block.available[row][:16])
    assert encoded.startswith(payload) == (not privacy)
    assert block.recovered == payload
    request['settings'].update(dropout_pct=85, malicious_pct=50)
    _, lost, _ = api('/api/upload-block', request)
    assert not lost['metrics']['block_recovered']
    assert api('/api/recovered-file?block_id=' + lost['block_id'])[0] == 404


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

@pytest.mark.parametrize('size', [32, 127, 512])
def test_stored_cell_overhead(size):
    metrics = simulate(Settings(block_size_kb=size), random.Random(1))[0].metrics
    assert metrics.expansion_factor == 1.5
    assert metrics.stored_cell_overhead == (metrics.total_shards * codec.CELL_COLUMNS) / (codec.K * codec.K)

def test_session_files_and_samples_are_isolated_and_expire():
    from concurrent.futures import ThreadPoolExecutor

    now = [0.0]
    a, b = CookieJar(), CookieJar()
    settings = {'zk_privacy_mode': True, 'sample_queries': 1}
    with serve(create_app(clock=lambda: now[0], session_ttl=30)) as call:
        def upload(jar, value):
            return call('/api/upload-block', {
                'filename': 'session.txt', 'data_base64': base64.b64encode(value).decode(),
                'settings': settings,
            }, jar=jar)[1]['block_id']

        with ThreadPoolExecutor(2) as executor:
            first = executor.submit(upload, a, b'session A')
            second = executor.submit(upload, b, b'session B')
            aid, bid = first.result(), second.result()
        assert call('/api/sample-shards', jar=a)[1]['block_id'] == aid
        assert call('/api/sample-shards', jar=b)[1]['block_id'] == bid
        assert call('/api/sample-shards?block_id=' + aid, jar=b)[0] == 409
        assert call('/api/recovered-file?block_id=' + aid, jar=a)[1] == b'session A'
        assert call('/api/recovered-file?block_id=' + bid, jar=b)[1] == b'session B'
        assert call('/api/recovered-file?block_id=' + aid, jar=b)[0] == 404
        now[0] = 30.0
        assert call('/api/sample-shards', jar=a)[0] == 409
        assert call('/api/recovered-file?block_id=' + aid, jar=a)[0] == 404


def test_simulation_and_upload_share_write_limit():
    now = [0.0]
    with serve(create_app(clock=lambda: now[0], write_limit=1)) as call:
        assert call('/api/simulate', {'sample_queries': 1})[0] == 200
        code, _, headers = call('/api/upload-block', {})
        assert code == 429 and headers['Retry-After'] == '60'
        now[0] = 60.0
        assert call('/api/simulate', {'sample_queries': 1})[0] == 200

def test_unavailable_rows_count_as_failed_queries():
    run, _ = simulate(Settings(dropout_pct=40, sample_queries=30), random.Random(42))
    m = run.metrics
    assert m.block_recovered and m.surviving_cells < m.total_cells
    assert 0 < m.failed_samples < m.sample_queries
    assert m.valid_samples + m.failed_samples == m.sample_queries == 30
    boundary = (codec.K - 1) / m.total_shards
    tail = sum(math.comb(30, i) * boundary**i * (1 - boundary)**(30 - i)
               for i in range(m.valid_samples, 31))
    assert m.das_confidence_pct == pytest.approx(100 * (1 - tail))

@pytest.mark.parametrize(('dropout', 'malicious', 'adaptive', 'recovered'), [
    (5, 0, True, True),
    (50, 5, True, True),
    (20, 35, True, True),
    (60, 15, False, False),
])
def test_judge_preset_outcomes(dropout, malicious, adaptive, recovered):
    settings = Settings(dropout_pct=dropout, malicious_pct=malicious,
                        adaptive_mode=adaptive, zk_privacy_mode=True, sample_queries=15)
    run, _ = simulate(settings, random.Random(77))
    assert run.metrics.block_recovered is recovered

def test_proxy_sessions_get_separate_write_buckets():
    a, b = CookieJar(), CookieJar()
    with serve(create_app(write_limit=1)) as call:
        for jar in (a, b):
            assert call('/api/simulate', {'sample_queries': 1}, jar=jar)[0] == 200
            assert call('/api/simulate', method='POST', jar=jar)[0] == 429


def test_persistent_session_survives_app_restart(tmp_path, monkeypatch):
    monkeypatch.setenv('GHOSTCHAIN_SESSION_DB', str(tmp_path / 'sessions.sqlite'))
    jar = CookieJar()
    with serve(create_app()) as call:
        code, run, _ = call('/api/simulate', {'sample_queries': 1}, jar=jar)
        assert code == 200
    with serve(create_app()) as call:
        code, samples, _ = call('/api/sample-shards?block_id=' + run['block_id'], jar=jar)
        assert code == 200 and samples['merkle_root'] == run['merkle_root']


def test_hosted_cookie_is_secure_even_on_http(monkeypatch):
    monkeypatch.setenv('GHOSTCHAIN_SECURE_COOKIE', '1')
    with serve(create_app()) as call:
        code, _, headers = call('/api/simulate', {'sample_queries': 1})
        cookie = headers['Set-Cookie']
        assert code == 200 and all(flag in cookie for flag in ('Secure', 'HttpOnly', 'SameSite=lax'))
