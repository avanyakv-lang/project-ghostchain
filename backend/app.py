import base64
import binascii
import sys
from pathlib import Path
from threading import Lock

from fastapi import FastAPI, HTTPException, Query
from fastapi.responses import Response
from pydantic import BaseModel, Field

from fastapi.middleware.cors import CORSMiddleware

# Direct app:app launches import this file without its backend package context.
if not __package__:
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from backend.models import NetworkSimulation, SampleResponse, Settings, Simulation
from backend.simulator import Block, sample_shards, simulate


class Upload(BaseModel):
    filename: str = Field(min_length=1, max_length=255)
    data_base64: str = Field(max_length=699052)
    settings: Settings


def create_app():
    api = FastAPI(title='GHOSTCHAIN Local API', version='2.0.0')
    api.add_middleware(
        CORSMiddleware,
        allow_origins=['https://project-ghostchain.vercel.app'],
        allow_origin_regex=(
            r'(?:https?://(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?'
            r'|https://project-ghostchain-[a-z0-9-]+\.vercel\.app)'
        ),
        allow_methods=['GET', 'POST'],
        allow_headers=['Content-Type'],
    )
    latest: Block | None = None
    lock = Lock()

    @api.get('/api/health')
    def health():
        return {'status': 'online', 'nodes': 100}

    def publish(settings, payload=None, filename=None):
        nonlocal latest
        result, block = simulate(settings, payload=payload, filename=filename)
        with lock:
            latest = block
        return result

    @api.post('/api/simulate', response_model=NetworkSimulation | Simulation)
    def run(settings: Settings, include_nodes: bool = False):
        result = publish(settings)
        return result if include_nodes else Simulation(**result.model_dump(exclude={'nodes'}))

    @api.post('/api/upload-block', response_model=NetworkSimulation)
    def upload(body: Upload):
        try:
            payload = base64.b64decode(body.data_base64, validate=True)
        except (ValueError, binascii.Error):
            raise HTTPException(422, 'Invalid base64 file data.')
        if not 0 < len(payload) <= 512 * 1024:
            raise HTTPException(422, 'Select a nonempty file up to 512 KB.')
        return publish(body.settings, payload, body.filename)

    @api.get('/api/recovered-file')
    def recovered_file(block_id: str):
        with lock:
            block = latest
        if block is None or block.block_id != block_id or block.recovered is None or not block.filename:
            raise HTTPException(404, 'No recovered file for this block.')
        return Response(block.recovered, media_type='application/octet-stream',
                        headers={'Content-Disposition': 'attachment', 'Cache-Control': 'no-store'})

    @api.get('/api/sample-shards', response_model=SampleResponse)
    def samples(count: int = Query(5, ge=1, le=30), inject_tamper: bool = False):
        with lock:
            block = latest
        if block is None:
            raise HTTPException(409, 'Simulate a block first.')
        return sample_shards(block, count, inject_tamper)

    return api


app = create_app()
