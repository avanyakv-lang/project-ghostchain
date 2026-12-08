import base64
import binascii
import sys
from pathlib import Path
from os import environ
from time import monotonic, time

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.responses import Response
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

from fastapi.middleware.cors import CORSMiddleware

# Direct app:app launches import this file without its backend package context.
if not __package__:
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from backend.models import NetworkSimulation, SampleResponse, Settings, Simulation
from backend.session_store import SessionStore, SQLiteSessionStore, WriteLimiter
from backend.simulator import sample_shards, simulate

SESSION_COOKIE = "ghostchain_session"


class Upload(BaseModel):
    filename: str = Field(min_length=1, max_length=255)
    data_base64: str = Field(max_length=699052)
    settings: Settings


def create_app(*, clock=monotonic, session_ttl=1800, write_limit=None):
    api = FastAPI(title='GHOSTCHAIN Local API', version='2.0.0')
    capacity = int(environ.get('GHOSTCHAIN_SESSION_CAPACITY', '50'))
    database = environ.get('GHOSTCHAIN_SESSION_DB')
    sessions = (SQLiteSessionStore(database, time, capacity=capacity, ttl=session_ttl)
                if database else SessionStore(clock, capacity=capacity, ttl=session_ttl))
    secure_cookie = (
        environ.get('GHOSTCHAIN_SECURE_COOKIE') == '1' or environ.get('RENDER') == 'true'
    )
    limit = write_limit if write_limit is not None else int(environ.get('GHOSTCHAIN_WRITES_PER_MINUTE', '10'))
    limiter = WriteLimiter(limit, clock)
    admissions = WriteLimiter(int(environ.get('GHOSTCHAIN_NEW_SESSIONS_PER_MINUTE', '120')), clock)

    @api.middleware('http')
    async def limit_writes(request: Request, call_next):
        if request.method == 'POST' and request.url.path.rstrip('/') in {'/api/simulate', '/api/upload-block'}:
            ip = request.client.host if request.client else 'unknown'
            token = request.cookies.get(SESSION_COOKIE)
            active = token is not None and await run_in_threadpool(sessions.contains, token)
            request.state.active_session = token if active else None
            retry_after = limiter.retry_after(token) if active else admissions.retry_after(ip)
            if retry_after is not None:
                return Response('{"detail":"Too many simulation requests."}', status_code=429,
                                media_type='application/json',
                                headers={'Retry-After': str(retry_after), 'Cache-Control': 'no-store'})
        return await call_next(request)

    @api.get('/api/health')
    def health():
        return {'status': 'online', 'nodes': 100}

    def publish(request, response, settings, payload=None, filename=None):
        result, block = simulate(settings, payload=payload, filename=filename)
        previous = getattr(request.state, 'active_session', None)
        token = sessions.put(previous, block)
        if token != previous:
            limiter.retry_after(token)
        response.set_cookie(SESSION_COOKIE, token, max_age=session_ttl, httponly=True,
                            samesite='lax', secure=secure_cookie or request.url.scheme == 'https', path='/api')
        response.headers['Cache-Control'] = 'private, no-store'
        return result

    @api.post('/api/simulate', response_model=NetworkSimulation | Simulation)
    def run(settings: Settings, request: Request, response: Response, include_nodes: bool = False):
        result = publish(request, response, settings)
        return result if include_nodes else Simulation(**result.model_dump(exclude={'nodes'}))

    @api.post('/api/upload-block', response_model=NetworkSimulation)
    def upload(body: Upload, request: Request, response: Response):
        try:
            payload = base64.b64decode(body.data_base64, validate=True)
        except (ValueError, binascii.Error):
            raise HTTPException(422, 'Invalid base64 file data.')
        if not 0 < len(payload) <= 512 * 1024:
            raise HTTPException(422, 'Select a nonempty file up to 512 KB.')
        return publish(request, response, body.settings, payload, body.filename)

    @api.get('/api/recovered-file')
    def recovered_file(block_id: str, request: Request):
        block = sessions.get(request.cookies.get(SESSION_COOKIE), block_id)
        if block is None or block.recovered is None or not block.filename:
            raise HTTPException(404, 'No recovered file for this block.')
        return Response(block.recovered, media_type='application/octet-stream',
                        headers={'Content-Disposition': 'attachment', 'Cache-Control': 'no-store'})

    @api.get('/api/sample-shards', response_model=SampleResponse)
    def samples(request: Request, response: Response, count: int = Query(5, ge=1, le=30),
                inject_tamper: bool = False, block_id: str | None = None):
        response.headers['Cache-Control'] = 'private, no-store'
        block = sessions.get(request.cookies.get(SESSION_COOKIE), block_id)
        if block is None:
            raise HTTPException(409, 'This session block is unavailable. Run the simulation again.')
        return sample_shards(block, count, inject_tamper)

    api.add_middleware(
        CORSMiddleware,
        allow_origins=['https://project-ghostchain.vercel.app'],
        allow_origin_regex=(
            r'(?:https?://(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?'
            r'|https://project-ghostchain-[a-z0-9-]+\.vercel\.app)'
        ),
        allow_credentials=True,
        allow_methods=['GET', 'POST'],
        allow_headers=['Content-Type'],
    )

    return api


app = create_app()
