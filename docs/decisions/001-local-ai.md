# 001 Local AI access

**Recommended and implemented:** Keep AI loopback-only through Vite. Mission Control has no AI controls, and the public function returns 404 without calling a provider. This preserves local development and prevents public provider-key use.

**Alternative:** Enable same-origin remote requests with request size limits and a shared per-IP rate limiter. This would make AI usable on the public site, but requires an owner-approved shared rate-limit store across serverless instances. No store is confirmed.
