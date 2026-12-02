// Run from the project root with GHOSTCHAIN_PYTHON set to the backend interpreter.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { resolve } from 'node:path'
import { createServer } from 'vite'
import { chromium } from 'playwright'

const child = spawn(
  process.env.GHOSTCHAIN_PYTHON || 'python',
  ['-m', 'uvicorn', 'backend.app:app', '--host', '127.0.0.1', '--port', '0'],
  { stdio: ['ignore', 'ignore', 'pipe'] },
)
let server, browser
try {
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
      proxy: { '^/api/(health|simulate|sample-shards)(?:[/?]|$)': backend },
    },
  })
  await server.listen()
  browser = await chromium.launch({
    channel: process.env.GHOSTCHAIN_BROWSER || 'chrome',
    headless: true,
  })
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(r.status() + ' ' + r.url())
  })
  await page.goto(server.resolvedUrls.local[0], { waitUntil: 'networkidle' })
  await page.getByText('RECOVERED', { exact: true }).waitFor()
  await page.getByText('ONLINE · 100 NODES', { exact: true }).waitFor()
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
    const response = page.waitForResponse(
      (r) =>
        r.url().includes('/api/simulate') && r.request().method() === 'POST',
    )
    await page.getByRole('button', { name: new RegExp(label) }).click()
    const result = await (await response).json()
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
  await page
    .getByRole('switch', { name: 'Adaptive Redundancy Scaling' })
    .click()
  await page.getByText('RECOVERED', { exact: true }).waitFor()
  await page.getByRole('button', { name: /Browser Light Client/ }).click()
  await page.getByText('ALL SHARDS VERIFIED', { exact: true }).waitFor()
  for (const count of [3, 8, 5]) {
    await page.getByRole('button', { name: String(count), exact: true }).click()
    await page.getByText('ALL SHARDS VERIFIED', { exact: true }).waitFor()
    assert.equal(await page.locator('.receipts details').count(), count)
  }
  await page
    .getByRole('switch', { name: 'Inject Malicious Tampered Shard' })
    .click()
  await page.getByText('TAMPERING CAUGHT IN BROWSER', { exact: true }).waitFor()
  assert.equal(await page.getByText('MISMATCH', { exact: true }).count(), 1)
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
  await page.route('**/api/simulate?include_nodes=true', route => {
    const target = new URL(route.request().url())
    target.search = ''
    return route.continue({url: target.href})
  })
  await page.getByRole('button', {name:'Chaos Control Center', exact:true}).click()
  await page.getByRole('button', {name:/Healthy Network/}).click()
  await page.getByText('AGGREGATE VIEW', {exact:true}).waitFor()
  await page.getByText('RECOVERED', {exact:true}).waitFor()
  assert.equal(await page.locator('[data-node]').count(), 0)
  assert.deepEqual(errors, [])
  console.log(
    'Verified 4 presets, 100 nodes, 10 leaderboard entries, static loss → adaptive recovery, 3/5/8 browser samples and tamper detection. Both target viewports passed. Zero console, page or HTTP errors.',
  )
} finally {
  await browser?.close()
  await server?.close()
  child.kill()
}
