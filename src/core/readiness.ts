import { dateKey, shortDuration } from './dates'
import { weekAverage } from './garmin'
import type { HealthDay, Workout } from './types'

// Tagesform: Faustregel aus Schlaf, HRV, Ruhepuls und den letzten Trainings. Kein geprüfter Messwert
// und nicht Garmins Training Readiness (die gibt die Personal API nicht heraus).
// Jedes Warnzeichen zählt 1, ein deutliches 2. Ab 2 Punkten „Mach locker“.
// „Gib Gas“ nur ohne Warnzeichen und wenn Schlaf und HRV beide gut sind.

export type Level = 'go' | 'normal' | 'easy'

export const LEVEL_TEXT: Record<Level, string> = { go: 'Gib Gas', normal: 'Normal trainieren', easy: 'Mach locker' }

export interface Readiness {
  level: Level
  /** Ganzer Satz, z. B. „Wenig Schlaf und HRV unter normal“ */
  reason: string
}

interface Signal {
  /** Warnpunkte: 0 = unauffällig, 1 = Warnzeichen, 2 = deutlich */
  warn: 0 | 1 | 2
  good?: boolean
  text: string
}

function sleepSignal(day: HealthDay): Signal | null {
  const { sleepMin, sleepScore } = day
  if (!sleepMin) return null
  if (sleepMin < 360) return sleepMin < 300 ? { warn: 2, text: 'sehr wenig Schlaf' } : { warn: 1, text: 'wenig Schlaf' }
  if (sleepScore && sleepScore < 60) return { warn: 1, text: 'schlecht geschlafen' }
  const good = sleepScore ? sleepScore >= 80 : sleepMin >= 450
  return { warn: 0, good, text: good ? 'gut geschlafen' : 'Schlaf okay' }
}

function hrvSignal(day: HealthDay, days: HealthDay[]): Signal | null {
  if (!day.hrv) return null
  if (day.hrvLow && day.hrvHigh) {
    if (day.hrv < day.hrvLow) return day.hrv < day.hrvLow * 0.85 ? { warn: 2, text: 'HRV deutlich unter normal' } : { warn: 1, text: 'HRV unter normal' }
    if (day.hrv > day.hrvHigh) return { warn: 0, text: 'HRV über normal' }
    return { warn: 0, good: true, text: 'HRV im Normalbereich' }
  }
  // Noch kein Normalbereich von Garmin: mit dem eigenen 7-Tage-Schnitt vergleichen
  const average = weekAverage(days, day.date, 'hrv')
  if (average === null) return null
  if (day.hrv < average * 0.85) return { warn: day.hrv < average * 0.7 ? 2 : 1, text: 'HRV niedriger als sonst' }
  return { warn: 0, good: true, text: 'HRV wie sonst' }
}

function pulseSignal(day: HealthDay, days: HealthDay[]): Signal | null {
  const average = weekAverage(days, day.date, 'restingHr')
  if (!day.restingHr || average === null) return null
  const more = Math.round(day.restingHr - average)
  return more >= 5 ? { warn: more >= 8 ? 2 : 1, text: `Ruhepuls ${more} höher als sonst` } : null
}

/** Lange oder sehr harte Einheiten gestern, oder viele Trainingstage am Stück. */
function trainingSignal(workouts: Workout[], now: number): Signal | null {
  const byDay = new Map<string, Workout[]>()
  for (const w of workouts) {
    if (w.endedAt === undefined) continue
    const key = dateKey(w.startedAt)
    byDay.set(key, [...(byDay.get(key) ?? []), w])
  }
  const dayBefore = (n: number) => {
    const d = new Date(now)
    d.setDate(d.getDate() - n)
    return byDay.get(dateKey(d)) ?? []
  }
  let streak = 0
  while (dayBefore(streak + 1).length > 0) streak++
  if (streak >= 4) return { warn: 1, text: `${streak} Tage am Stück trainiert` }
  const yesterday = dayBefore(1)
  const time = yesterday.reduce((sum, w) => sum + w.endedAt! - w.startedAt, 0)
  if (time >= 120 * 60_000) return { warn: 1, text: `gestern ${shortDuration(time)} trainiert` }
  if (yesterday.some((w) => (w.cardio?.rpe ?? 0) >= 9)) return { warn: 1, text: 'gestern sehr harte Einheit' }
  return null
}

/** „a, b und c“, vorne groß */
function sentence(parts: string[]): string {
  const text = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} und ${parts[parts.length - 1]}` : parts[0]
  return text[0].toUpperCase() + text.slice(1)
}

/** Null, solange Schlaf und HRV der letzten Nacht fehlen: alte Werte sagen nichts über heute. */
export function readiness(days: HealthDay[], workouts: Workout[], now = Date.now()): Readiness | null {
  const day = days.find((d) => d.date === dateKey(now))
  if (!day) return null
  const sleep = sleepSignal(day)
  const hrv = hrvSignal(day, days)
  if (!sleep && !hrv) return null

  const signals = [sleep, hrv, pulseSignal(day, days), trainingSignal(workouts, now)].filter((s) => s !== null)
  const warnings = signals.filter((s) => s.warn > 0)
  const points = warnings.reduce((sum, s) => sum + s.warn, 0)
  const level: Level = points >= 2 ? 'easy' : points === 0 && sleep?.good && hrv?.good ? 'go' : 'normal'
  return { level, reason: sentence((warnings.length > 0 ? warnings : signals).map((s) => s.text)) }
}
