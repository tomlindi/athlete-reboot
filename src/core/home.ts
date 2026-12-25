import { dateKey, startOfWeek } from './dates'
import { isRunning, programWeek, weekDays, type WeekDay } from './program'
import type { HealthDay, Program, RestDay, Workout } from './types'

// Daten für den Home-Bildschirm: heutige Einheiten, die Woche im Überblick, letzte Erholungswerte. Reine Funktionen.

export type DayMark = 'good' | 'meh' | 'cardio' | 'done' | 'rest' | ''

/** Farbe eines Tages im Kalender. Gut gewinnt, sobald ein Training an dem Tag gut war. */
export function dayStatus(workouts: Workout[], isRest: boolean): DayMark {
  if (workouts.length === 0) return isRest ? 'rest' : ''
  if (workouts.some((w) => w.rating === 'good')) return 'good'
  if (workouts.some((w) => w.rating === 'meh')) return 'meh'
  return workouts.every((w) => w.type === 'cardio') ? 'cardio' : 'done'
}

export interface ProgramSession extends WeekDay {
  programId: string
  week: number
}

/** Alle Einheiten laufender Programme in dieser Woche, nach Tag sortiert. */
function weekSessions(programs: Program[], workouts: Workout[], now: number): ProgramSession[] {
  return programs
    .filter((p) => isRunning(p, now))
    .flatMap((p) => {
      const week = programWeek(p, now)
      return weekDays(p, week, workouts, now).map((d) => ({ ...d, programId: p.id, week }))
    })
    .sort((a, b) => a.date - b.date)
}

/** Heutige Programm-Einheiten (offen oder erledigt) und die nächste offene in dieser Woche. */
export function todaySessions(programs: Program[], workouts: Workout[], now = Date.now()): { today: ProgramSession[]; next: ProgramSession | null } {
  const all = weekSessions(programs, workouts, now)
  const key = dateKey(now)
  return {
    today: all.filter((s) => dateKey(s.date) === key),
    next: all.find((s) => s.status === 'upcoming') ?? null,
  }
}

export interface OverviewDay {
  key: string
  day: number
  mark: DayMark
  isToday: boolean
  /** Einheit aus einem Programm, die noch kommt */
  planned: boolean
}

export interface WeekOverview {
  days: OverviewDay[]
  /** Trainingszeit dieser Woche in ms, Gym und Ausdauer */
  time: number
}

/** Montag bis Sonntag der laufenden Woche. */
export function weekOverview(data: { workouts: Workout[]; restDays: RestDay[]; programs: Program[] }, now = Date.now()): WeekOverview {
  const finished = data.workouts.filter((w) => w.endedAt !== undefined)
  const rest = new Set(data.restDays.map((r) => r.date))
  const planned = new Set(
    weekSessions(data.programs, data.workouts, now)
      .filter((s) => s.status === 'today' || s.status === 'upcoming')
      .map((s) => dateKey(s.date)),
  )
  const today = dateKey(now)
  let time = 0
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(startOfWeek(now))
    d.setDate(d.getDate() + i)
    const key = dateKey(d)
    const list = finished.filter((w) => dateKey(w.startedAt) === key)
    for (const w of list) time += w.endedAt! - w.startedAt
    const mark = dayStatus(list, rest.has(key))
    return { key, day: d.getDate(), mark, isToday: key === today, planned: mark === '' && planned.has(key) }
  })
  return { days, time }
}

/** Letzter Tag mit Schlaf, Body Battery, HRV oder Ruhepuls. Ein Tag nur mit Schritten sagt nichts über die Erholung. */
export function latestRecovery(days: HealthDay[]): HealthDay | null {
  return [...days].reverse().find((d) => d.sleepMin ?? d.batteryMax ?? d.hrv ?? d.restingHr) ?? null
}
