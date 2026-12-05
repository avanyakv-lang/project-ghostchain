// Run from the project root with GHOSTCHAIN_PYTHON set to the backend interpreter.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, mkdir } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { resolve } from 'node:path'
import { createServer } from 'vite'
import { chromium } from 'playwright'

const existingUrl = process.env.GHOSTCHAIN_REHEARSAL_URL
const child = existingUrl
  ? null
  : spawn(
      process.env.GHOSTCHAIN_PYTHON || 'python',
      [
        '-m',
        'uvicorn',
        'backend.app:app',
        '--host',
        '127.0.0.1',
        '--port',
        '0',
      ],
      { stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, GHOSTCHAIN_WRITES_PER_MINUTE: '200' } },
    )
let server, browser, context
try {
  if (child) {
    const backend = await new Promise((ok, fail) => {
      let log = ''
      const timeout = setTimeout(
        () => fail(new Error('Backend startup timeout: ' + log)),
        15000,
      )
      child.stderr.on('data', (b) => {
        log += b
        const url = log.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0]
        if (url) {
          clearTimeout(timeout)
          ok(url)
        }
      })
      child.once('error', fail)
      child.once('exit', (code) => {
        clearTimeout(timeout)
        fail(new Error('Backend exited ' + code + ' ' + log))
      })
    })
    server = await createServer({
      configFile: resolve('apps/web/vite.config.ts'),
      logLevel: 'warn',
      server: {
        host: '127.0.0.1',
        port: 0,
        proxy: {
          '^/api/(health|simulate|sample-shards|upload-block|recovered-file)(?:[/?]|$)':
            backend,
        },
      },
    })
    await server.listen()
  }
  browser = await chromium.launch({
    ...(process.env.GHOSTCHAIN_CHROMIUM
      ? { executablePath: process.env.GHOSTCHAIN_CHROMIUM }
      : { channel: process.env.GHOSTCHAIN_BROWSER || 'chrome' }),
    headless: true,
  })
  const capture = process.env.GHOSTCHAIN_CAPTURE
  if (capture) await mkdir(capture, { recursive: true })
  context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    ...(capture && process.argv.includes('--record')
      ? { recordVideo: { dir: capture } }
      : {}),
  })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(r.status() + ' ' + r.url())
  })
  await page.goto(existingUrl || server.resolvedUrls.local[0], {
    waitUntil: 'networkidle',
  })
  await page.getByText('RECOVERED', { exact: true }).waitFor()
  await page.getByText('ONLINE · 100 NODES', { exact: true }).waitFor()
  async function round(action, matches = () => true) {
    const response = page.waitForResponse((r) => {
      if (
        !/\/api\/(simulate|upload-block)/.test(r.url()) ||
        r.request().method() !== 'POST'
      )
        return false
      const request = r.request().postDataJSON()
      return matches(request.settings ?? request)
    })
    await action()
    const result = await (await response).json()
    await page.waitForFunction(
      (id) => document.querySelector('.block-badge')?.title === id,
      result.block_id,
    )
    return result
  }
  const slider = (name) => page.getByRole('slider', { name })
  const setSlider = (name, key, value) =>
    round(
      () => slider(name).fill(String(value)),
      (settings) => settings[key] === value,
    )
  const privacy = page.getByRole('switch', {
    name: 'Encrypted Blind Sampling (AES-256-GCM)',
  })
  const healthy = () =>
    round(
      () => page.getByRole('button', { name: /Healthy Network/ }).click(),
      (s) => s.dropout_pct === 5 && s.malicious_pct === 0 && s.zk_privacy_mode,
    )
  async function checkTelemetry(result) {
    const m = result.metrics
    for (const value of Object.values(m))
      if (typeof value === 'number') assert.ok(Number.isFinite(value))
    const card = page
      .locator('.kpi')
      .filter({ hasText: 'Sampling bandwidth saved' })
    const subtitle = await card.locator('.kpi-detail').innerText()
    const match = /^([\d.,]+) KB light \/ ([\d.,]+) KB full$/.exec(subtitle)
    assert.ok(match, subtitle)
    const [light, full] = match
      .slice(1)
      .map((s) => Number(s.replaceAll(',', '')))
    assert.equal(light, Number(m.ghostchain_light_client_kb.toFixed(2)))
    assert.equal(await card.locator('.kpi-detail').getAttribute('title'),
      m.actual_downloaded_bytes.toLocaleString('en-US') + ' bytes light / ' +
      (m.traditional_full_node_kb * 1024).toLocaleString('en-US') + ' bytes full')
    assert.equal(full, m.traditional_full_node_kb)
    const format = (value) =>
      value.toLocaleString('en-US', { maximumFractionDigits: 2 })
    assert.equal(
      await card.locator('.kpi-val').innerText(),
      format((1 - m.ghostchain_light_client_kb / full) * 100) + '%',
    )
    assert.equal(
      await page.locator('.chart-label .cyan-text').innerText(),
      match[1] + ' KB',
    )
    assert.equal(await page.locator('.tile').count(), m.total_shards)
    assert.equal(
      await page.locator('.log-scroll .event').count(),
      result.audit_logs.length,
    )
    assert.equal(await page.locator('.kpi').count(), 4)
    assert.doesNotMatch(await page.locator('main').innerText(), /\bNaN\b/)
  }
  assert.equal(await slider('DAS sample queries').inputValue(), '15')
  await checkTelemetry(await setSlider('Block size', 'block_size_kb', 32))
  for (const value of [1, 8, 15, 23, 30])
    await checkTelemetry(
      await setSlider('DAS sample queries', 'sample_queries', value),
    )
  for (const value of [33, 127, 256, 511, 512])
    await checkTelemetry(await setSlider('Block size', 'block_size_kb', value))
  await checkTelemetry(await setSlider('Node dropout', 'dropout_pct', 40))
  await checkTelemetry(await setSlider('Malicious nodes', 'malicious_pct', 10))
  await checkTelemetry(
    await round(
      () => privacy.click(),
      (s) => !s.zk_privacy_mode,
    ),
  )
  await healthy()
  await setSlider('Node dropout', 'dropout_pct', 40)
  const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
  for (const [upload, original, name] of [
    [
      {
        name: 'judge.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from('GHOSTCHAIN file recovery\n'.repeat(128)),
      },
      Buffer.from('GHOSTCHAIN file recovery\n'.repeat(128)),
      'judge.txt',
    ],
    [
      resolve('apps/web/public/project/demo-poster.png'),
      await readFile('apps/web/public/project/demo-poster.png'),
      'demo-poster.png',
    ],
  ]) {
    const result = await round(
      () => page.locator('input[type=file]').setInputFiles(upload),
      (settings) => settings.dropout_pct === 40,
    )
    assert.equal(result.original_sha256, digest(original))
    assert.equal(result.metrics.recovered_sha256, digest(original))
    await page.getByText(/Reconstructed SHA-256 verified/).waitFor()
    const downloadPromise = page.waitForEvent('download')
    await page.getByRole('link', { name: 'Download recovered-' + name }).click()
    const download = await downloadPromise
    assert.equal(download.suggestedFilename(), 'recovered-' + name)
    assert.equal(
      digest(await readFile(await download.path())),
      digest(original),
    )
  }
  await round(
    () => privacy.click(),
    (s) => !s.zk_privacy_mode,
  )
  await page.getByText(/Reconstructed SHA-256 verified/).waitFor()
  await page.getByRole('slider', { name: 'Node dropout' }).press('End')
  await page.getByRole('slider', { name: 'Malicious nodes' }).press('End')
  await page
    .getByText('DATA LOST · file unrecoverable', { exact: true })
    .waitFor()
  assert.equal(
    await page.getByRole('link', { name: /Download recovered-/ }).count(),
    0,
  )
  await round(() =>
    page.getByRole('button', { name: 'Use generated block' }).click(),
  )
  await healthy()
  await page.getByText('RECOVERED', { exact: true }).waitFor()
  assert.equal(await page.locator('[data-node]').count(), 100)
  assert.equal(await page.locator('.economics tbody tr').count(), 10)
  await page.evaluate(() => document.fonts.ready)
  for (const [width, height] of [
    [1280, 720],
    [1920, 1080],
  ]) {
    await page.setViewportSize({ width, height })
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      'horizontal overflow',
    )
    const boxes = await page
      .locator('.command-grid > .stack')
      .evaluateAll((els) =>
        els.map((e) => ({
          left: e.getBoundingClientRect().left,
          right: e.getBoundingClientRect().right,
        })),
      )
    assert.ok(
      boxes[0].right <= boxes[1].left && boxes[1].right <= boxes[2].left,
      'overlapping panels',
    )
    if (process.env.GHOSTCHAIN_CAPTURE)
      await page.screenshot({
        path: resolve(
          process.env.GHOSTCHAIN_CAPTURE,
          'dashboard-' + width + '.png',
        ),
      })
  }
  for (const [label, drop, mal] of [
    ['50% Node Nuke', 50, 5],
    ['Sybil Poisoning Attack', 20, 35],
    ['Static Collapse', 60, 15],
  ]) {
    const response = page.waitForResponse((r) => {
      if (!r.url().includes('/api/simulate') || r.request().method() !== 'POST')
        return false
      const settings = r.request().postDataJSON()
      return settings.dropout_pct === drop && settings.malicious_pct === mal
    })
    await page.getByRole('button', { name: new RegExp(label) }).click()
    const result = await (await response).json()
    assert.equal(result.metrics.block_recovered, drop !== 60)
    assert.equal(result.nodes_summary.offline, drop)
    assert.equal(result.nodes_summary.malicious, mal)
    await page.waitForFunction(
      (id) => document.querySelector('.block-badge')?.title === id,
      result.block_id,
    )
    assert.equal(
      await page.locator('.tile').count(),
      result.metrics.total_shards,
    )
  }
  await page.getByText('DATA LOST', { exact: true }).waitFor()
  await checkTelemetry(
    await round(
      () =>
        page
          .getByRole('switch', { name: 'Adaptive Redundancy Scaling' })
          .click(),
      (s) => s.adaptive_mode,
    ),
  )
  await page.getByText('RECOVERED', { exact: true }).waitFor()
  await page.getByRole('button', { name: /Browser Light Client/ }).click()
  await page.getByText('MERKLE PATHS VALID', { exact: true }).waitFor()
  for (const count of [3, 8, 5]) {
    await page.getByRole('button', { name: String(count), exact: true }).click()
    await page.getByText('MERKLE PATHS VALID', { exact: true }).waitFor()
    assert.equal(await page.locator('.receipts details').count(), count)
  }
  await page
    .getByRole('switch', { name: 'Inject Malicious Tampered Shard' })
    .click()
  await page.getByText('TAMPERING CAUGHT IN BROWSER', { exact: true }).waitFor()
  assert.equal(await page.getByText('MISMATCH', { exact: true }).count(), 1)
  const hashes = await page
    .locator('.receipts details')
    .first()
    .locator('dd')
    .allTextContents()
  assert.match(hashes[0], /^[0-9a-f]{64}$/)
  assert.match(hashes[1], /^[0-9a-f]{64}$/)
  assert.notEqual(hashes[0], hashes[1])
  for (const [width, height] of [
    [1280, 720],
    [1920, 1080],
  ]) {
    await page.setViewportSize({ width, height })
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    )
  }
  // Exercise the deployed legacy contract using the real default API response.
  await page.route('**/api/simulate?include_nodes=true', (route) => {
    const target = new URL(route.request().url())
    target.search = ''
    return route.continue({ url: target.href })
  })
  await page
    .getByRole('button', { name: 'Chaos Control Center', exact: true })
    .click()
  await page.getByRole('button', { name: /Healthy Network/ }).click()
  await page.getByText('AGGREGATE VIEW', { exact: true }).waitFor()
  await page.getByText('RECOVERED', { exact: true }).waitFor()
  assert.equal(await page.locator('[data-node]').count(), 0)
  assert.deepEqual(errors, [])
  console.log(
    'Verified upload, AES-GCM and plaintext recovery, unrecoverable file state, measured bandwidth, four presets, 3/5/8 Merkle samples and tamper detection. Both target viewports passed. Zero console, page or HTTP errors.',
  )
} finally {
  await context?.close()
  await browser?.close()
  await server?.close()
  child?.kill()
}
