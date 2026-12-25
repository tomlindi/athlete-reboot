// Zwischenstation für Athlete Reboot (Cloudflare Worker). Einrichtung: docs/garmin.md
// Garmin erlaubt keine Abfragen direkt aus dem Browser, und der Key gehört nicht in die App.
// Der Worker prüft den Zugangscode, holt die Daten bei Garmin und reicht sie durch. Er speichert nichts.
//
// Braucht zwei Secrets: GARMIN_KEY (Key von Garmin) und APP_CODE (Zugangscode aus der App).

const GARMIN = 'https://personal.connectapi.garmin.com'
const HERKUNFT = ['https://tomlindi.github.io', 'http://localhost:5173']
const TAG = 86_400_000
const MAX_TAGE = 31
const VO2_TAGE = 365

const BEREICHE = {
  tage: (a, b) => `/usersummary-service/v2/dailysummaries?startDate=${a}&endDate=${b}`,
  schlaf: (a, b) => `/sleep-service/sleep/dailySleepSummariesByDate?startDate=${a}&endDate=${b}`,
  hrv: (a, b) => `/hrv-service/hrv/daily/${a}/${b}`,
}

class Fehler extends Error {
  constructor(code, status) {
    super(code)
    this.status = status
  }
}

// Der Token gilt 24 Stunden. Er bleibt nur im Arbeitsspeicher des Workers.
let token = null

async function tokenHolen(key) {
  const r = await fetch(`${GARMIN}/personalapitoken-service/personal-api/personal-api-key/token`, {
    method: 'POST',
    headers: { Authorization: `ApiKey ${key}`, 'User-Agent': 'garmin-privat/1.0' },
  })
  if (r.status === 429) throw new Fehler('limit', 503)
  if ([400, 401, 403].includes(r.status)) throw new Fehler('garmin_key', 502)
  if (!r.ok) throw new Fehler('garmin', 502)
  return (await r.text()).trim().replace(/^"|"$/g, '')
}

async function garmin(pfad, key) {
  for (let versuch = 0; ; versuch++) {
    token ??= await tokenHolen(key)
    const r = await fetch(GARMIN + pfad, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'User-Agent': 'garmin-privat/1.0' },
    })
    if (r.status === 401 && versuch === 0) {
      token = null // abgelaufen: einmal neu holen
      continue
    }
    if (r.status === 429) throw new Fehler('limit', 503)
    // 400/404 kommt auch, wenn es für den Zeitraum noch nichts gibt
    if (r.status === 400 || r.status === 404) return { daten: null }
    if (!r.ok) return { daten: null, problem: `HTTP ${r.status}` }
    const text = await r.text()
    return { daten: text.trim() ? JSON.parse(text) : null }
  }
}

/** Vergleich über Hashes, damit die Antwortzeit nichts über den Code verrät. */
async function gleich(a, b) {
  const hash = async (s) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))
  const [x, y] = await Promise.all([hash(a), hash(b)])
  return x.reduce((summe, v, i) => summe | (v ^ y[i]), 0) === 0
}

function zeitraum(params) {
  const lesen = (name) => {
    const s = params.get(name) ?? ''
    const t = /^\d{4}-\d{2}-\d{2}$/.test(s) ? Date.parse(`${s}T00:00:00Z`) : NaN
    if (Number.isNaN(t)) throw new Fehler('zeitraum', 400)
    return t
  }
  const von = lesen('from')
  const bis = lesen('to')
  if (bis < von || bis - von >= MAX_TAGE * TAG) throw new Fehler('zeitraum', 400)
  return [von, bis]
}

async function abgleich(request, env) {
  if (!env.GARMIN_KEY || (env.APP_CODE ?? '').length < 20) throw new Fehler('einrichtung', 500)
  const code = (request.headers.get('Authorization') ?? '').replace(/^Bearer /, '')
  if (!(await gleich(code, env.APP_CODE.trim()))) throw new Fehler('zugang', 401)

  const [von, bis] = zeitraum(new URL(request.url).searchParams)
  const key = env.GARMIN_KEY.trim()
  const antwort = { tage: [], schlaf: [], hrv: [], aktivitaeten: null, vo2max: null, probleme: [] }
  const tag = (t) => new Date(t).toISOString().slice(0, 10)

  const akt = await garmin('/activitylist-service/activities/search/activities?start=0&limit=50', key)
  antwort.aktivitaeten = akt.daten
  if (akt.problem) antwort.probleme.push(`aktivitaeten: ${akt.problem}`)

  // VO2max gibt es nur an Tagen mit passender Einheit, deshalb immer das ganze Jahr. Lehnt Garmin das ab, die letzten 4 Wochen.
  const vo2 = (tage) => garmin(`/metrics-service/metrics/maxmet/daily/${tag(bis - (tage - 1) * TAG)}/${tag(bis)}`, key)
  let v = await vo2(VO2_TAGE)
  if (!v.daten) v = await vo2(28)
  antwort.vo2max = v.daten
  if (v.problem) antwort.probleme.push(`vo2max: ${v.problem}`)

  for (let a = von; a <= bis; a += 7 * TAG) {
    const b = Math.min(a + 6 * TAG, bis)
    await Promise.all(
      Object.entries(BEREICHE).map(async ([name, pfad]) => {
        const r = await garmin(pfad(tag(a), tag(b)), key)
        if (r.daten) antwort[name].push(r.daten)
        if (r.problem) antwort.probleme.push(`${name}: ${r.problem}`)
      }),
    )
  }
  return antwort
}

export default {
  async fetch(request, env) {
    const herkunft = request.headers.get('Origin')
    const headers = { 'Cache-Control': 'no-store', Vary: 'Origin' }
    if (HERKUNFT.includes(herkunft)) {
      headers['Access-Control-Allow-Origin'] = herkunft
      headers['Access-Control-Allow-Headers'] = 'Authorization'
      headers['Access-Control-Max-Age'] = '86400'
    }
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers })
    if (request.method !== 'GET' || new URL(request.url).pathname !== '/sync') {
      return Response.json({ fehler: 'unbekannt' }, { status: 404, headers })
    }
    try {
      return Response.json(await abgleich(request, env), { headers })
    } catch (e) {
      const bekannt = e instanceof Fehler
      return Response.json({ fehler: bekannt ? e.message : 'intern' }, { status: bekannt ? e.status : 500, headers })
    }
  },
}
