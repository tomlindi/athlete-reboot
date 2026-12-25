import { newId } from './ids'
import { dateKey } from './dates'
import { SPORT_LABEL } from './cardio'
import type { GarminConnection, HealthDay, Sport, Workout } from './types'

// Garmin-Daten übersetzen: Der Worker (worker/garmin-worker.js) reicht Garmins Antworten unverändert durch,
// hier werden daraus Erholungstage und Ausdauer-Einheiten. Reine Funktionen.

const DAY = 86_400_000
export const FIRST_SYNC_DAYS = 28

export interface GarminResponse {
  tage?: unknown
  schlaf?: unknown
  hrv?: unknown
  aktivitaeten?: unknown
  /** Fehlt bei Workern vor 0.16 */
  vo2max?: unknown
  probleme?: string[]
}

type Raw = Record<string, unknown>
const isRaw = (o: unknown): o is Raw => typeof o === 'object' && o !== null && !Array.isArray(o)

/** Erste Zahl unter einem der Pfade, z. B. „heartRate.restingValue“. */
function num(o: Raw | undefined, ...paths: string[]): number | undefined {
  for (const p of paths) {
    let x: unknown = o
    for (const part of p.split('.')) x = isRaw(x) ? x[part] : undefined
    if (typeof x === 'number' && Number.isFinite(x)) return x
  }
  return undefined
}

/** Alle Objekte mit Datum, egal wie tief Garmin sie verpackt. */
function byDate(o: unknown, out = new Map<string, Raw>()): Map<string, Raw> {
  if (Array.isArray(o)) o.forEach((x) => byDate(x, out))
  else if (isRaw(o)) {
    const d = o.calendarDate ?? o.date
    if (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}/.test(d)) out.set(d.slice(0, 10), o)
    else Object.values(o).forEach((x) => byDate(x, out))
  }
  return out
}

const min = (sec: number | undefined) => (sec === undefined ? undefined : Math.round(sec / 60))
/** Garmin meldet fehlende Messungen teils als 0 oder negativ. */
const positive = (v: number | undefined) => (v !== undefined && v > 0 ? v : undefined)

/** VO2max pro Tag. Garmin liefert je Eintrag `generic` (Laufen) und `cycling`, jeweils mit eigenem Datum. */
function parseVo2(o: unknown, out = new Map<string, Partial<HealthDay>>()): Map<string, Partial<HealthDay>> {
  if (Array.isArray(o)) o.forEach((x) => parseVo2(x, out))
  else if (isRaw(o)) {
    if (!('generic' in o) && !('cycling' in o)) Object.values(o).forEach((x) => parseVo2(x, out))
    for (const [from, to] of [['generic', 'vo2Run'], ['cycling', 'vo2Bike']] as const) {
      const x = o[from]
      if (!isRaw(x) || typeof x.calendarDate !== 'string') continue
      const value = positive(num(x, 'vo2MaxPreciseValue')) ?? positive(num(x, 'vo2MaxValue'))
      const date = x.calendarDate.slice(0, 10)
      if (value) out.set(date, { ...out.get(date), [to]: Math.round(value * 10) / 10 })
    }
  }
  return out
}

export function parseHealth(r: GarminResponse): HealthDay[] {
  const [days, sleep, hrv] = [byDate(r.tage), byDate(r.schlaf), byDate(r.hrv)]
  const vo2 = parseVo2(r.vo2max)
  const dates = [...new Set([...days.keys(), ...sleep.keys(), ...hrv.keys(), ...vo2.keys()])].sort()
  return dates
    .map((date) => {
      const d = days.get(date)
      const s = sleep.get(date)
      const h = hrv.get(date)
      const all: Omit<HealthDay, 'date'> = {
        sleepMin: positive(min(num(s, 'sleepTimeSeconds'))),
        deepMin: min(num(s, 'deepSleepSeconds')),
        remMin: min(num(s, 'remSleepSeconds')),
        lightMin: min(num(s, 'lightSleepSeconds')),
        awakeMin: min(num(s, 'awakeSleepSeconds')),
        napMin: positive(min(num(s, 'napTimeSeconds'))),
        sleepScore: positive(num(s, 'sleepScores.overall.value')),
        hrv: positive(num(h, 'lastNightAvg')),
        hrvLow: positive(num(h, 'baseline.balancedLow')),
        hrvHigh: positive(num(h, 'baseline.balancedUpper')),
        restingHr: positive(num(d, 'heartRate.restingValue')),
        batteryMax: positive(num(d, 'bodyBattery.maxValue')),
        batteryMin: positive(num(d, 'bodyBattery.minValue')),
        batteryNow: positive(num(d, 'bodyBattery.latestValue')),
        stress: positive(num(d, 'stress.avgLevel')),
        steps: num(d, 'movement.steps.value'),
        activeKcal: num(d, 'calories.burnedActive'),
      }
      return { date, ...defined(all), ...vo2.get(date) }
    })
    .filter((x) => Object.keys(x).length > 1)
}

function defined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>
}

/** Neue Werte überschreiben alte, fehlende löschen nichts. */
export function mergeHealth(old: HealthDay[], fresh: HealthDay[]): HealthDay[] {
  const map = new Map(old.map((d) => [d.date, d]))
  for (const d of fresh) map.set(d.date, { ...map.get(d.date), ...d })
  return [...map.values()].sort((a, b) => a.date.localeCompare(b.date))
}

/** Garmin-Sportart → App-Sportart. Null = nicht unterstützt (Gehen, Kraft, Yoga …). */
export function garminSport(type: string): Sport | null {
  if (/motor/.test(type)) return null
  if (/running/.test(type)) return 'laufen'
  if (/cycling|biking|bike/.test(type)) return 'rad'
  if (/swimming/.test(type)) return 'schwimmen'
  return null
}

function startOf(a: Raw): number {
  const gmt = typeof a.startTimeGMT === 'string' ? a.startTimeGMT : null
  const local = typeof a.startTimeLocal === 'string' ? a.startTimeLocal : null
  const text = (gmt ?? local ?? '').replace(' ', 'T').replace(/(\.\d+)?Z?$/, '')
  return Date.parse(gmt ? `${text}Z` : text)
}

export interface ActivityMerge {
  /** Neue und ergänzte Einheiten zum Speichern */
  changed: Workout[]
  added: number
  completed: number
  /** Aktivitäten ohne passende Sportart */
  unsupported: number
}

/**
 * Übernimmt Garmin-Aktivitäten. Schon importierte und bewusst gelöschte werden übersprungen.
 * Passt eine Aktivität zu einer selbst eingetragenen Einheit (gleiche Sportart und überlappend oder
 * am selben Tag fast gleich lang), wird diese um Puls und Strecke ergänzt statt doppelt angelegt.
 */
export function mergeActivities(workouts: Workout[], raw: unknown, ignored: string[]): ActivityMerge {
  const list = Array.isArray(raw) ? raw : isRaw(raw) ? (Object.values(raw).find(Array.isArray) ?? []) : []
  const known = new Set([...ignored, ...workouts.map((w) => w.garminId).filter(Boolean)])
  const current = [...workouts]
  const result: ActivityMerge = { changed: [], added: 0, completed: 0, unsupported: 0 }

  for (const a of list) {
    if (!isRaw(a) || a.activityId === undefined || a.activityId === null) continue
    const garminId = String(a.activityId)
    if (known.has(garminId)) continue
    const type = isRaw(a.activityType) ? a.activityType.typeKey : a.activityType
    const sport = garminSport(String(type ?? '').toLowerCase())
    if (!sport) {
      result.unsupported++
      continue
    }
    const startedAt = startOf(a)
    const sec = num(a, 'duration')
    if (!Number.isFinite(startedAt) || !sec || sec < 1) continue
    const endedAt = startedAt + Math.round(sec) * 1000
    // Läuft in der App gerade dieselbe Einheit, erst nach dem Beenden abgleichen
    if (current.some((w) => w.type === 'cardio' && w.endedAt === undefined && endedAt > w.startedAt)) continue
    known.add(garminId)

    const distanceM = positive(num(a, 'distance'))
    const avgHr = positive(num(a, 'averageHR'))
    const values = defined({
      distanceM: distanceM && Math.round(distanceM),
      avgHr: avgHr && Math.round(avgHr),
    })
    const i = current.findIndex((w) => {
      if (w.garminId || w.cardio?.sport !== sport || w.endedAt === undefined) return false
      const own = w.endedAt - w.startedAt
      const overlap = Math.min(w.endedAt, endedAt) - Math.max(w.startedAt, startedAt)
      const sameLength = Math.abs(own - sec * 1000) <= sec * 1000 * 0.15
      return overlap > Math.min(own, sec * 1000) / 2 || (sameLength && dateKey(w.startedAt) === dateKey(startedAt))
    })
    if (i >= 0) {
      const w = { ...current[i], garminId, cardio: { ...values, ...current[i].cardio!, sport } }
      current[i] = w
      result.changed.push(w)
      result.completed++
    } else {
      const w: Workout = { id: newId(), type: 'cardio', title: SPORT_LABEL[sport], startedAt, endedAt, exercises: [], garminId, cardio: { sport, ...values } }
      current.push(w)
      result.changed.push(w)
      result.added++
    }
  }
  return result
}

/** Zeitraum für den Abgleich: beim ersten Mal 4 Wochen, danach ab 3 Tage vor dem letzten Abgleich. */
export function syncRange(lastSync: number | undefined, now = Date.now()): { from: string; to: string } {
  const back = lastSync ? Math.ceil((now - lastSync) / DAY) + 3 : FIRST_SYNC_DAYS - 1
  const from = new Date(now)
  from.setDate(from.getDate() - Math.min(FIRST_SYNC_DAYS - 1, Math.max(3, back)))
  return { from: dateKey(from), to: dateKey(now) }
}

export class GarminError extends Error {}

const ERRORS: Record<string, string> = {
  zugang: 'Der Zugangscode stimmt nicht. Vergleiche ihn mit APP_CODE bei Cloudflare.',
  einrichtung: 'Beim Worker fehlen noch GARMIN_KEY oder APP_CODE (mindestens 20 Zeichen).',
  garmin_key: 'Garmin nimmt den Key nicht an. Vielleicht ist er abgelaufen. Erstelle einen neuen und trage ihn bei Cloudflare ein.',
  limit: 'Garmin bremst gerade zu viele Abfragen. Versuche es in ein paar Minuten nochmal.',
}

/** Prüft die Worker-Adresse. Der Code wird mitgeschickt, deshalb nur verschlüsselt (oder lokal zum Testen). */
export function normalizeWorkerUrl(input: string): string {
  let url: URL
  try {
    url = new URL(/^https?:\/\//.test(input.trim()) ? input.trim() : `https://${input.trim()}`)
  } catch {
    throw new GarminError('Die Adresse stimmt nicht. Sie sieht etwa so aus: https://garmin.name.workers.dev')
  }
  if (url.protocol !== 'https:' && url.hostname !== 'localhost') throw new GarminError('Die Adresse muss mit https:// beginnen.')
  return url.origin
}

export async function fetchGarmin(c: GarminConnection, now = Date.now()): Promise<GarminResponse> {
  const { from, to } = syncRange(c.lastSync, now)
  let res: Response
  try {
    res = await fetch(`${c.url}/sync?from=${from}&to=${to}`, { headers: { Authorization: `Bearer ${c.code}` } })
  } catch {
    throw new GarminError('Der Worker ist nicht erreichbar. Prüfe die Adresse und deine Internetverbindung.')
  }
  const body: unknown = await res.json().catch(() => null)
  if (!res.ok) throw new GarminError(ERRORS[isRaw(body) ? String(body.fehler) : ''] ?? `Der Abgleich hat nicht geklappt (Fehler ${res.status}).`)
  if (!isRaw(body) || !('tage' in body)) throw new GarminError('Unter dieser Adresse antwortet nicht der Garmin-Worker.')
  return body as GarminResponse
}

/** Durchschnitt der 7 Tage vor `date`. Erst ab 3 Werten, sonst sagt er nichts aus. */
export function weekAverage(days: HealthDay[], date: string, key: Exclude<keyof HealthDay, 'date'>): number | null {
  const d = new Date(`${date}T12:00:00`)
  d.setDate(d.getDate() - 7)
  const from = dateKey(d)
  const values = days.filter((x) => x.date >= from && x.date < date).map((x) => x[key]).filter((v) => v !== undefined)
  return values.length < 3 ? null : values.reduce((a, b) => a + b, 0) / values.length
}

/** Garmins Stufen für den Schlafwert */
export const sleepScoreLabel = (v: number) => (v >= 90 ? 'Ausgezeichnet' : v >= 80 ? 'Gut' : v >= 60 ? 'Mäßig' : 'Schlecht')
