import { describe, expect, it } from 'vitest'
import { readiness } from './readiness'
import { lighterPlan, startProgramSession, withLighterWeek } from './program'
import type { HealthDay, Plan, Program, Workout } from './types'

const NOW = new Date(2026, 0, 9, 8).getTime()
const good: HealthDay = { date: '2026-01-09', sleepMin: 460, sleepScore: 84, hrv: 55, hrvLow: 48, hrvHigh: 66, restingHr: 52 }
const before: HealthDay[] = [5, 6, 7, 8].map((d) => ({ date: `2026-01-0${d}`, restingHr: 52, hrv: 55 }))
const run = (over: Partial<HealthDay> = {}, workouts: Workout[] = []) => readiness([...before, { ...good, ...over }], workouts, NOW)
const gym = (day: number, minutes = 60): Workout => {
  const startedAt = new Date(2026, 0, day, 17).getTime()
  return { id: `w${day}`, type: 'gym', title: 'Push', startedAt, endedAt: startedAt + minutes * 60_000, exercises: [] }
}

describe('readiness', () => {
  it('gibt Gas, wenn Schlaf und HRV gut sind', () => {
    expect(run()).toEqual({ level: 'go', reasons: ['Schlaf gut (84)', 'HRV im Normalbereich'] })
  })

  it('bleibt bei einem einzelnen Warnzeichen auf normal und nennt nur dieses', () => {
    expect(run({ sleepMin: 340 })).toEqual({ level: 'normal', reasons: ['Nur 5:40 h Schlaf'] })
    expect(run({ sleepScore: 70 })?.level).toBe('normal')
  })

  it('macht locker bei zwei Warnzeichen oder einem deutlichen', () => {
    expect(run({ sleepMin: 340, hrv: 45 })).toEqual({ level: 'easy', reasons: ['Nur 5:40 h Schlaf', 'HRV 45, normal 48–66'] })
    expect(run({ sleepMin: 280 })?.level).toBe('easy')
    expect(run({ restingHr: 61 })).toEqual({ level: 'easy', reasons: ['Ruhepuls 9 über deinem Schnitt'] })
  })

  it('zählt lange Einheiten gestern und viele Tage am Stück', () => {
    expect(run({}, [gym(8, 60)])?.level).toBe('go')
    expect(run({}, [gym(8, 130)])?.reasons).toEqual(['Gestern 2:10 h trainiert'])
    expect(run({}, [5, 6, 7, 8].map((d) => gym(d)))?.reasons).toEqual(['4 Tage am Stück trainiert'])
  })

  it('urteilt nicht ohne Werte der letzten Nacht', () => {
    expect(readiness(before, [], NOW)).toBeNull()
    expect(readiness([{ date: '2026-01-09', steps: 500, restingHr: 70 }], [], NOW)).toBeNull()
  })
})

describe('leichter starten', () => {
  const plan: Plan = { id: 'a', name: 'Beine', order: 0, exercises: [{ id: 'x', exerciseId: 'kniebeuge', sets: 3, repMin: 6, repMax: 8, restSec: 120 }] }
  const program: Program = { id: 'p', name: 'P', startDate: '2026-01-05', weeks: 4, days: [{ weekday: 4, planId: 'a' }], rules: { gymExtraSet: false, cardioProgress: true } }

  it('kürzt die Sätze, ohne Plan oder Programm zu ändern', () => {
    expect(lighterPlan(plan).exercises[0].sets).toBe(2)
    const w = startProgramSession(withLighterWeek(program, 1), plan, 1, 4, [], NOW)
    expect(w.exercises[0].sets).toHaveLength(2)
    expect(w.program).toEqual({ programId: 'p', week: 1, weekday: 4 })
    expect(program.lighterWeeks).toBeUndefined()
    expect(plan.exercises[0].sets).toBe(3)
  })
})
