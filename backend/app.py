from threading import Lock

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware

from .models import NetworkSimulation, SampleResponse, Settings, Simulation
from .simulator import Block, sample_shards, simulate


def create_app():
    api = FastAPI(title='GHOSTCHAIN Local API', version='1.0.0')
    api.add_middleware(CORSMiddleware, allow_origins=['*'], allow_methods=['*'], allow_headers=['*'])
    latest: Block | None = None
    lock = Lock()

    @api.get('/api/health')
    def health():
        return {'status': 'online', 'nodes': 100}

    @api.post('/api/simulate', response_model=NetworkSimulation | Simulation)
    def run(settings: Settings, include_nodes: bool = False):
        nonlocal latest
        result, block = simulate(settings)
        with lock:
            latest = block
        return result if include_nodes else Simulation(**result.model_dump(exclude={'nodes'}))

    @api.get('/api/sample-shards', response_model=SampleResponse)
    def samples(count: int = Query(5, ge=1, le=30), inject_tamper: bool = False):
        with lock:
            block = latest
        if block is None:
            raise HTTPException(409, 'Simulate a block first.')
        return sample_shards(block, count, inject_tamper)

    return api


app = create_app()
