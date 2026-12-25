import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const env = { GARMIN_KEY: 'test-key', APP_CODE: 'a'.repeat(32) }
const ORIGIN = 'https://tomlindi.github.io'
let worker
let calls
let answer

beforeEach(async () => {
  vi.resetModules()
  worker = (await import('./garmin-worker.js')).default
  calls = []
  answer = () => Response.json([])
  vi.stubGlobal('fetch', async (url, init) => {
    calls.push({ url, auth: init.headers.Authorization })
    return url.endsWith('/token') ? new Response('"tok"') : answer(url)
  })
})
afterEach(() => vi.unstubAllGlobals())

const get = (code = env.APP_CODE, query = 'from=2026-01-01&to=2026-01-10', e = env) =>
  worker.fetch(new Request(`https://w.dev/sync?${query}`, { headers: { Origin: ORIGIN, Authorization: `Bearer ${code}` } }), e)

it('fragt Garmin nur mit richtigem Code', async () => {
  for (const code of ['', 'falsch', 'a'.repeat(31)]) expect((await get(code)).status).toBe(401)
  expect((await get('', undefined, { GARMIN_KEY: 'x', APP_CODE: '' })).status).toBe(500)
  expect(calls).toEqual([])
})

it('teilt den Zeitraum in Wochen und holt den Token einmal', async () => {
  const r = await get()
  expect(r.status).toBe(200)
  expect(r.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN)
  expect(calls.filter((c) => c.url.endsWith('/token'))).toEqual([{ url: expect.any(String), auth: 'ApiKey test-key' }])
  expect(calls.filter((c) => c.url.includes('/hrv/')).map((c) => c.url.split('/daily/')[1])).toEqual(['2026-01-01/2026-01-07', '2026-01-08/2026-01-10'])
  expect(calls.at(-1).auth).toBe('Bearer tok')
})

it('lehnt ungültige Zeiträume ab', async () => {
  for (const q of ['', 'from=x&to=y', 'from=2026-01-02&to=2026-01-01', 'from=2025-01-01&to=2026-01-01']) expect((await get(undefined, q)).status).toBe(400)
})

it('erneuert einen abgelaufenen Token einmal', async () => {
  let first = true
  answer = () => (first ? ((first = false), new Response('', { status: 401 })) : Response.json([]))
  expect((await get()).status).toBe(200)
  expect(calls.filter((c) => c.url.endsWith('/token')).length).toBe(2)
})

it('meldet Limit und behandelt 404 als leer', async () => {
  answer = () => new Response('', { status: 429 })
  expect(await (await get()).json()).toEqual({ fehler: 'limit' })
  answer = () => new Response('', { status: 404 })
  expect(await (await get()).json()).toMatchObject({ tage: [], probleme: [] })
})

it('holt VO2max für ein Jahr und weicht sonst auf 4 Wochen aus', async () => {
  const range = () => calls.filter((c) => c.url.includes('/maxmet/')).map((c) => c.url.split('/daily/')[1])
  answer = (url) => Response.json(url.includes('/maxmet/') ? [{ generic: {} }] : [])
  expect((await (await get()).json()).vo2max).toEqual([{ generic: {} }])
  expect(range()).toEqual(['2025-01-11/2026-01-10'])
  calls = []
  answer = (url) => (url.includes('2025-01-11') ? new Response('', { status: 400 }) : Response.json([]))
  await get()
  expect(range()).toEqual(['2025-01-11/2026-01-10', '2025-12-14/2026-01-10'])
})

it('gibt fremden Seiten keine Freigabe', async () => {
  const r = await worker.fetch(new Request('https://w.dev/sync', { method: 'OPTIONS', headers: { Origin: 'https://example.com' } }), env)
  expect(r.headers.get('Access-Control-Allow-Origin')).toBeNull()
})
