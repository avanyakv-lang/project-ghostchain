import type { IncomingMessage, ServerResponse } from 'node:http'

/** AI is available only through the local Vite middleware. */
export default function handler(_request: IncomingMessage, response: ServerResponse) {
  response.setHeader('Content-Type', 'application/json')
  response.setHeader('Cache-Control', 'no-store')
  response.statusCode = 404
  response.end(JSON.stringify({ error: 'AI assistance is not available on this deployment' }))
}
