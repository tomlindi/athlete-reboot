import { describe, expect, it } from 'vitest'
import {
  addExercise,
  addSet,
  addWarmupSet,
  completeSet,
  createWorkout,
  failSet,
  finishWorkout,
  matchingPrevious,
  replaceExercise,
  setLabels,
  summarize,
  toggleWarmup,
  updateSet,
} from './workout'
import { goalState, normalizeTarget, workoutFromPlan } from './plans'
import { exerciseSessions, newBests, weekComparison } from './progress'
import { parsePlanImport } from './planImport'
import { DEFAULT_EXERCISES } from './exercises'
import type { Plan, SetEntry, Workout } from './types'

const set = (kg: number, reps: number, warmup = false): SetEntry => ({
  id: Math.random().toString(36),
  kg,
  reps,
  done: true,
  failure: false,
  ...(warmup ? { warmup: true } : {}),
})

function finished(startedAt: number, sets: SetEntry[], exerciseId = 'bankdruecken'): Workout {
  return { id: `w${startedAt}`, type: 'gym', title: 'T', startedAt, endedAt: startedAt + 3600_000, exercises: [{ id: `e${startedAt}`, exerciseId, sets }] }
}

describe('Aufwärmsätze im Training', () => {
  it('fügt Aufwärmsätze vor den Arbeitssätzen ein und nummeriert nur Arbeitssätze', () => {
    let w = addExercise(createWorkout(0), 'bankdruecken')
    const id = w.exercises[0].id
    w = addSet(w, id)
    w = addWarmupSet(w, id)
    w = addWarmupSet(w, id)
    const sets = w.exercises[0].sets
    expect(sets.map((s) => !!s.warmup)).toEqual([true, true, false, false])
    expect(setLabels(sets)).toEqual(['W1', 'W2', '1', '2'])
    expect(setLabels([{ warmup: true }, {}])).toEqual(['W', '1'])
  })

  it('markiert einen Satz als Aufwärmsatz, schiebt ihn nach vorn und hebt Muskelversagen auf', () => {
    let w = addExercise(createWorkout(0), 'bankdruecken')
    const id = w.exercises[0].id
    w = addSet(w, id)
    const second = w.exercises[0].sets[1].id
    w = failSet(w, id, second, 120, 0)
    w = toggleWarmup(w, id, second)
    const sets = w.exercises[0].sets
    expect(sets[0].id).toBe(second)
    expect(sets[0]).toMatchObject({ warmup: true, failure: false })
    w = toggleWarmup(w, id, second)
    expect(w.exercises[0].sets.find((s) => s.id === second)?.warmup).toBeUndefined()
  })

  it('kein Muskelversagen bei Aufwärmsätzen', () => {
    let w = addExercise(createWorkout(0), 'bankdruecken')
    const id = w.exercises[0].id
    w = addWarmupSet(w, id)
    const warm = w.exercises[0].sets[0].id
    const next = failSet(w, id, warm, 120, 0)
    expect(next.exercises[0].sets[0].failure).toBe(false)
    expect(next.rest).toBeUndefined()
  })

  it('Pause nach Aufwärmsatz ist höchstens 1:00', () => {
    let w = addExercise(createWorkout(0), 'bankdruecken')
    const id = w.exercises[0].id
    w = addWarmupSet(w, id)
    const [warm, work] = w.exercises[0].sets
    expect(completeSet(w, id, warm.id, 180, 0).rest?.total).toBe(60)
    expect(completeSet(w, id, work.id, 180, 0).rest?.total).toBe(180)
    expect(completeSet(w, id, warm.id, 45, 0).rest?.total).toBe(45)
  })

  it('zählt Aufwärmsätze nicht in Sätze und Volumen', () => {
    let w = addExercise(createWorkout(0), 'bankdruecken')
    const id = w.exercises[0].id
    w = addWarmupSet(w, id)
    const [warm, work] = w.exercises[0].sets
    w = updateSet(w, id, warm.id, { kg: 40, reps: 10, done: true })
    w = updateSet(w, id, work.id, { kg: 80, reps: 5, done: true })
    expect(summarize(w)).toMatchObject({ sets: 1, warmups: 1, volume: 400 })
    // Beim Beenden bleiben erledigte Aufwärmsätze erhalten
    expect(finishWorkout(w, 'good', 1).exercises[0].sets).toHaveLength(2)
  })

  it('vergleicht „Letztes“ getrennt nach Aufwärm- und Arbeitssätzen', () => {
    const prev = [set(40, 10, true), set(80, 6), set(82.5, 5)]
    const now = [{ warmup: true }, { warmup: true }, {}, {}]
    expect(matchingPrevious(now, 0, prev)?.kg).toBe(40)
    expect(matchingPrevious(now, 1, prev)).toBeUndefined()
    expect(matchingPrevious(now, 2, prev)?.kg).toBe(80)
    expect(matchingPrevious(now, 3, prev)?.kg).toBe(82.5)
  })

  it('neue Übung und neuer Satz übernehmen Arbeitssätze, nicht das Aufwärmen', () => {
    const prev = [set(40, 10, true), set(80, 6)]
    let w = addExercise(createWorkout(0), 'bankdruecken', prev)
    expect(w.exercises[0].sets[0]).toMatchObject({ kg: 80, reps: 6 })
    const id = w.exercises[0].id
    w = addWarmupSet(w, id, prev)
    expect(w.exercises[0].sets[0]).toMatchObject({ kg: 40, reps: 10, warmup: true })
    w = addSet(w, id, prev)
    expect(w.exercises[0].sets[2]).toMatchObject({ kg: 80, reps: 6 })
  })

  it('beim Tauschen bleiben Aufwärmsätze Aufwärmsätze', () => {
    let w = addExercise(createWorkout(0), 'bankdruecken')
    const id = w.exercises[0].id
    w = addWarmupSet(w, id)
    w = replaceExercise(w, id, 'schraegbank-lh', [set(30, 10, true), set(60, 8)])
    expect(w.exercises[0].sets).toMatchObject([
      { warmup: true, kg: 30 },
      { kg: 60, reps: 8 },
    ])
  })
})

describe('Aufwärmsätze in Plänen', () => {
  const plan: Plan = {
    id: 'p',
    name: 'Push',
    order: 0,
    exercises: [{ id: 'pe', exerciseId: 'bankdruecken', sets: 3, repMin: 6, repMax: 8, restSec: 120, warmupSets: 2 }],
  }

  it('startet mit den geplanten Aufwärmsätzen, vorbefüllt vom letzten Mal', () => {
    const last = finished(1000, [set(40, 10, true), set(60, 5, true), set(80, 8), set(80, 7), set(80, 6)])
    const w = workoutFromPlan(plan, [last], 5000)
    const sets = w.exercises[0].sets
    expect(sets).toHaveLength(5)
    expect(sets.map((s) => !!s.warmup)).toEqual([true, true, false, false, false])
    expect(sets.map((s) => s.kg)).toEqual([40, 60, 80, 80, 80])
    expect(w.exercises[0].target?.sets).toBe(3)
  })

  it('Planziel zählt nur Arbeitssätze', () => {
    const entry = { id: 'e', exerciseId: 'bankdruecken', target: { sets: 2, repMin: 6, repMax: 8, restSec: 120 }, sets: [set(40, 12, true), set(80, 5), set(80, 8)] }
    expect(goalState(entry)).toBe('open')
    expect(goalState({ ...entry, sets: [set(40, 3, true), set(80, 8), set(80, 8)] })).toBe('reached')
  })

  it('begrenzt Aufwärmsätze auf 0–5', () => {
    expect(normalizeTarget({ sets: 3, repMin: 8, repMax: 10, restSec: 120, warmupSets: 9 }).warmupSets).toBe(5)
    expect(normalizeTarget({ sets: 3, repMin: 8, repMax: 10, restSec: 120, warmupSets: 0 })).not.toHaveProperty('warmupSets')
  })

  it('Import liest warmupSets', () => {
    const json = JSON.stringify({ plans: [{ name: 'A', type: 'gym', exercises: [{ name: 'Bankdrücken', warmupSets: 2, sets: 3, reps: '6-8' }] }] })
    const r = parsePlanImport(json, { exercises: DEFAULT_EXERCISES, plans: [], programs: [] })
    expect(r.plans[0].exercises[0].warmupSets).toBe(2)
  })
})

describe('Aufwärmsätze in Statistiken', () => {
  it('zählen nicht für Bestwerte und Wochenvergleich', () => {
    const a = finished(Date.UTC(2026, 10, 23, 10), [set(80, 5)])
    const b = finished(Date.UTC(2026, 10, 24, 10), [set(120, 5, true), set(80, 5)])
    expect(exerciseSessions([a, b], 'bankdruecken').map((s) => s.kg)).toEqual([80, 80])
    expect(newBests(b, [a, b])).toEqual([])
    const week = weekComparison([a, b], Date.UTC(2026, 10, 25, 10))
    expect(week.current.sets).toBe(2)
    expect(week.current.volume).toBe(800)
  })
})
