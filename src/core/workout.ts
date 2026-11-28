import { newId } from './ids'
import { entryFlag, entryMeasure, MEASURE_UNIT } from './measure'
import { moveItem } from './order'
import type { ExerciseEntry, Measure, SetEntry, Workout } from './types'

// Reine Funktionen: Sie verändern nichts, sondern geben immer ein neues Training zurück.

export function createWorkout(now = Date.now(), title = 'Freies Training'): Workout {
  return { id: newId(), type: 'gym', title, startedAt: now, exercises: [] }
}

export function emptySet(prefill?: Pick<SetEntry, 'kg' | 'reps'>, warmup = false): SetEntry {
  const set: SetEntry = { id: newId(), kg: prefill?.kg ?? null, reps: prefill?.reps ?? null, done: false, failure: false }
  return warmup ? { ...set, warmup: true } : set
}

// ---------- Aufwärmsätze ----------

export const isWarmup = (s: Pick<SetEntry, 'warmup'>) => s.warmup === true
/** Arbeitssätze: alles außer Aufwärmsätzen */
export const workingSets = <T extends Pick<SetEntry, 'warmup'>>(sets: T[]): T[] => sets.filter((s) => !isWarmup(s))
export const warmupSets = <T extends Pick<SetEntry, 'warmup'>>(sets: T[]): T[] => sets.filter(isWarmup)

/**
 * Anzeige-Nummer eines Satzes: Aufwärmsätze heißen „W“ (bei mehreren „W1“, „W2“),
 * Arbeitssätze werden ohne die Aufwärmsätze durchgezählt (1, 2, 3).
 */
export function setLabels(sets: Pick<SetEntry, 'warmup'>[]): string[] {
  const warmups = warmupSets(sets).length
  let w = 0
  let n = 0
  return sets.map((s) => (isWarmup(s) ? (warmups > 1 ? `W${++w}` : 'W') : String(++n)))
}

/**
 * Passender Satz vom letzten Mal für die Spalte „Letztes“ und zum Vorbefüllen:
 * Aufwärmsätze werden mit Aufwärmsätzen verglichen, Arbeitssätze mit Arbeitssätzen.
 */
export function matchingPrevious(sets: Pick<SetEntry, 'warmup'>[], index: number, previous: SetEntry[]): SetEntry | undefined {
  const set = sets[index]
  if (!set) return undefined
  const warm = isWarmup(set)
  const pos = sets.slice(0, index).filter((s) => isWarmup(s) === warm).length
  return previous.filter((p) => isWarmup(p) === warm)[pos]
}

/**
 * Fügt eine Übung mit einem ersten Satz hinzu, vorbefüllt mit dem ersten Satz vom letzten Mal.
 * `measure`: Bei Zeit- und Strecken-Übungen speichern die Sätze Sekunden bzw. Meter statt Wiederholungen.
 */
export function addExercise(w: Workout, exerciseId: string, previous: SetEntry[] = [], measure: Measure = 'reps'): Workout {
  const first = workingSets(previous)[0] ?? previous[0]
  const entry: ExerciseEntry = {
    id: newId(),
    exerciseId,
    ...entryFlag(measure),
    sets: [emptySet(first ? { kg: first.kg, reps: first.reps } : undefined)],
  }
  return { ...w, exercises: [...w.exercises, entry] }
}

/** Verschiebt eine Übung im laufenden Training (z. B. nach dem Ziehen). */
export function moveExercise(w: Workout, from: number, to: number): Workout {
  return { ...w, exercises: moveItem(w.exercises, from, to) }
}

/**
 * Tauscht eine Übung im laufenden Training gegen eine andere. Gleiche Satzzahl, vorbefüllt mit
 * dem letzten Mal der neuen Übung. Die Plan-Vorgabe bleibt, wenn die Messart gleich ist.
 * Bereits erledigte Sätze der alten Übung fallen weg. Der Plan selbst ändert sich nicht.
 */
export function replaceExercise(w: Workout, entryId: string, exerciseId: string, previous: SetEntry[] = [], measure: Measure = 'reps'): Workout {
  const next = mapEntry(w, entryId, (e) => {
    const count = Math.max(1, e.sets.length)
    const sameMeasure = entryMeasure(e) === measure
    const { timed: _t, distance: _d, target, ...rest } = e
    // Aufwärm- und Arbeitssätze bleiben, wie sie waren, vorbefüllt mit dem passenden Satz der neuen Übung
    const working = workingSets(previous)
    const sets = Array.from({ length: count }, (_, i) => {
      const warm = isWarmup(e.sets[i] ?? {})
      const p = matchingPrevious(e.sets, i, previous) ?? (warm ? undefined : working[working.length - 1])
      return emptySet(p ? { kg: p.kg, reps: p.reps } : undefined, warm)
    })
    return { ...rest, exerciseId, ...entryFlag(measure), ...(sameMeasure && target ? { target } : {}), sets }
  })
  return w.hold?.entryId === entryId ? cancelHold(next) : next
}

export function removeExercise(w: Workout, entryId: string): Workout {
  const next = { ...w, exercises: w.exercises.filter((e) => e.id !== entryId) }
  return w.hold?.entryId === entryId ? cancelHold(next) : next
}

function mapEntry(w: Workout, entryId: string, fn: (e: ExerciseEntry) => ExerciseEntry): Workout {
  return { ...w, exercises: w.exercises.map((e) => (e.id === entryId ? fn(e) : e)) }
}

/**
 * Neuer Arbeitssatz: übernimmt Gewicht und Wiederholungen des vorigen Arbeitssatzes in diesem Training,
 * sonst den passenden Arbeitssatz vom letzten Mal.
 */
export function addSet(w: Workout, entryId: string, previous: SetEntry[] = []): Workout {
  return mapEntry(w, entryId, (e) => {
    const working = workingSets(e.sets)
    const last = working[working.length - 1]
    const fromPrevious = workingSets(previous)[working.length]
    const prefill = last ? { kg: last.kg, reps: last.reps } : fromPrevious
    return { ...e, sets: [...e.sets, emptySet(prefill)] }
  })
}

/**
 * Neuer Aufwärmsatz: kommt nach den vorhandenen Aufwärmsätzen und vor die Arbeitssätze.
 * Vorbefüllt mit dem passenden Aufwärmsatz vom letzten Mal, sonst leer.
 */
export function addWarmupSet(w: Workout, entryId: string, previous: SetEntry[] = []): Workout {
  return mapEntry(w, entryId, (e) => {
    const count = warmupSets(e.sets).length
    const p = warmupSets(previous)[count]
    const set = emptySet(p ? { kg: p.kg, reps: p.reps } : undefined, true)
    const at = e.sets.findIndex((s) => !isWarmup(s))
    const sets = at < 0 ? [...e.sets, set] : [...e.sets.slice(0, at), set, ...e.sets.slice(at)]
    return { ...e, sets }
  })
}

/**
 * Satz zum Aufwärmsatz machen oder zurück zum Arbeitssatz. Aufwärmsätze rücken dabei nach vorn,
 * damit sie immer vor den Arbeitssätzen stehen. Muskelversagen gibt es beim Aufwärmen nicht.
 */
export function toggleWarmup(w: Workout, entryId: string, setId: string): Workout {
  return mapEntry(w, entryId, (e) => {
    const sets = e.sets.map((s): SetEntry => {
      if (s.id !== setId) return s
      if (isWarmup(s)) {
        const { warmup: _w, ...rest } = s
        return rest
      }
      return { ...s, warmup: true, failure: false }
    })
    return { ...e, sets: [...warmupSets(sets), ...workingSets(sets)] }
  })
}

export function updateSet(w: Workout, entryId: string, setId: string, patch: Partial<SetEntry>): Workout {
  return mapEntry(w, entryId, (e) => ({
    ...e,
    sets: e.sets.map((s) => (s.id === setId ? { ...s, ...patch } : s)),
  }))
}

export function removeSet(w: Workout, entryId: string, setId: string): Workout {
  const next = mapEntry(w, entryId, (e) => ({ ...e, sets: e.sets.filter((s) => s.id !== setId) }))
  return w.hold?.setId === setId ? cancelHold(next) : next
}

/** Haken setzen oder entfernen. */
export function toggleDone(w: Workout, entryId: string, setId: string): Workout {
  const set = findSet(w, entryId, setId)
  if (!set) return w
  return updateSet(w, entryId, setId, { done: !set.done, failure: set.done ? false : set.failure })
}

/** Muskelversagen markieren. Ein Satz bis zum Versagen gilt automatisch als erledigt. Nicht bei Aufwärmsätzen. */
export function toggleFailure(w: Workout, entryId: string, setId: string): Workout {
  const set = findSet(w, entryId, setId)
  if (!set || isWarmup(set)) return w
  return updateSet(w, entryId, setId, { failure: !set.failure, done: set.failure ? set.done : true })
}

function findSet(w: Workout, entryId: string, setId: string): SetEntry | undefined {
  return w.exercises.find((e) => e.id === entryId)?.sets.find((s) => s.id === setId)
}

// ---------- Pausentimer ----------

/** Startet eine Pause von `sec` Sekunden ab jetzt. Eine laufende Pause wird ersetzt. */
export function startRest(w: Workout, sec: number, now = Date.now()): Workout {
  return { ...w, rest: { endsAt: now + sec * 1000, total: sec } }
}

/** Verlängert die laufende Pause, z. B. um 15 Sekunden. */
export function extendRest(w: Workout, sec: number, now = Date.now()): Workout {
  if (!w.rest) return w
  const endsAt = Math.max(w.rest.endsAt, now) + sec * 1000
  return { ...w, rest: { endsAt, total: w.rest.total + sec } }
}

export function stopRest(w: Workout): Workout {
  if (!w.rest) return w
  const { rest: _rest, ...rest } = w
  return rest
}

/** Verbleibende Pause in Sekunden (aufgerundet), 0 wenn vorbei oder keine Pause läuft. */
export function restRemaining(w: Workout, now = Date.now()): number {
  return w.rest ? Math.max(0, Math.ceil((w.rest.endsAt - now) / 1000)) : 0
}

/** Pause nach einem Aufwärmsatz: höchstens 1:00 */
export const WARMUP_REST_MAX = 60

function restAfter(w: Workout, entryId: string, set: SetEntry, defaultRestSec: number): number {
  const sec = w.exercises.find((e) => e.id === entryId)?.target?.restSec ?? defaultRestSec
  return isWarmup(set) ? Math.min(sec, WARMUP_REST_MAX) : sec
}

/**
 * Haken setzen. Wird ein Satz dadurch erledigt, startet die Pause:
 * mit der Pausenzeit aus dem Plan, sonst mit der Standard-Pause aus den Einstellungen.
 * Nach Aufwärmsätzen ist die Pause höchstens 1:00 lang.
 */
export function completeSet(w: Workout, entryId: string, setId: string, defaultRestSec: number, now = Date.now()): Workout {
  const before = findSet(w, entryId, setId)
  const next = toggleDone(w, entryId, setId)
  if (!before || before.done) return next
  return startRest(next, restAfter(w, entryId, before, defaultRestSec), now)
}

/** Muskelversagen markieren. Wird der Satz dadurch erst erledigt, startet ebenfalls die Pause. */
export function failSet(w: Workout, entryId: string, setId: string, defaultRestSec: number, now = Date.now()): Workout {
  const before = findSet(w, entryId, setId)
  const next = toggleFailure(w, entryId, setId)
  if (!before || isWarmup(before) || before.done || before.failure) return next
  return startRest(next, restAfter(w, entryId, before, defaultRestSec), now)
}

// ---------- Countdown für Zeit-Übungen ----------

/**
 * Startet den Countdown für einen Satz einer Zeit-Übung. Die geplante Zeit wird in den Satz
 * geschrieben. Eine laufende Pause oder ein anderer Countdown wird beendet.
 */
export function startHold(w: Workout, entryId: string, setId: string, sec: number, now = Date.now()): Workout {
  const total = Math.max(1, Math.round(sec))
  const next = updateSet(stopRest(w), entryId, setId, { reps: total })
  return { ...next, hold: { entryId, setId, startedAt: now, endsAt: now + total * 1000, total } }
}

export function cancelHold(w: Workout): Workout {
  if (!w.hold) return w
  const { hold: _hold, ...rest } = w
  return rest
}

/** Verbleibende Haltezeit in Sekunden (aufgerundet). */
export function holdRemaining(w: Workout, now = Date.now()): number {
  return w.hold ? Math.max(0, Math.ceil((w.hold.endsAt - now) / 1000)) : 0
}

/**
 * Beendet den Countdown: Der Satz wird abgehakt, mit der tatsächlich gehaltenen Zeit
 * (bei vorzeitigem „Fertig“ weniger als geplant), und die Pause startet.
 */
export function finishHold(w: Workout, defaultRestSec: number, now = Date.now()): Workout {
  const hold = w.hold
  if (!hold) return w
  const held = Math.min(hold.total, Math.max(1, Math.round((Math.min(now, hold.endsAt) - hold.startedAt) / 1000)))
  let next = updateSet(cancelHold(w), hold.entryId, hold.setId, { reps: held })
  const set = findSet(next, hold.entryId, hold.setId)
  if (set && !set.done) next = completeSet(next, hold.entryId, hold.setId, defaultRestSec, now)
  return next
}

/**
 * Erledigte Arbeitssätze und Volumen (kg × Wdh) eines Trainings. Zeit- und Strecken-Übungen zählen nicht ins Volumen,
 * Aufwärmsätze zählen nirgends mit, nur getrennt unter `warmups`.
 */
export function summarize(w: Workout): { sets: number; volume: number; exercises: number; warmups: number } {
  let sets = 0
  let volume = 0
  let warmups = 0
  for (const e of w.exercises) {
    for (const s of e.sets) {
      if (!s.done) continue
      if (isWarmup(s)) {
        warmups++
        continue
      }
      sets++
      if (entryMeasure(e) === 'reps') volume += (s.kg ?? 0) * (s.reps ?? 0)
    }
  }
  return { sets, volume, warmups, exercises: w.exercises.filter((e) => e.sets.some((s) => s.done)).length }
}

/** Beim Beenden: nicht abgehakte Sätze und leere Übungen fallen weg. */
export function finishWorkout(w: Workout, rating: Workout['rating'], now = Date.now()): Workout {
  const exercises = w.exercises
    .map((e) => ({ ...e, sets: e.sets.filter((s) => s.done) }))
    .filter((e) => e.sets.length > 0)
  return { ...cancelHold(stopRest(w)), exercises, rating, endedAt: now }
}

/**
 * Die Sätze dieser Übung aus dem letzten beendeten Training.
 * Grundlage für die Spalte „Letztes Mal“ und das Vorbefüllen.
 */
export function previousSets(workouts: Workout[], exerciseId: string, beforeWorkoutId?: string): SetEntry[] {
  const finished = workouts
    .filter((w) => w.endedAt !== undefined && w.id !== beforeWorkoutId)
    .sort((a, b) => b.startedAt - a.startedAt)
  for (const w of finished) {
    const entry = w.exercises.find((e) => e.exerciseId === exerciseId)
    if (entry && entry.sets.length > 0) return entry.sets
  }
  return []
}

/** Liest Eingaben wie „82,5“ oder „82.5“. Leer oder ungültig = null. */
export function parseNumber(input: string): number | null {
  const cleaned = input.trim().replace(',', '.')
  if (cleaned === '') return null
  const n = Number(cleaned)
  return Number.isFinite(n) && n >= 0 ? n : null
}

/** Zahl für die Anzeige im deutschen Format, ohne unnötige Nachkommastellen. */
export function formatNumber(n: number | null): string {
  if (n === null) return ''
  return n.toLocaleString('de-DE', { maximumFractionDigits: 2 })
}

/** „82,5 × 8“, bei Zeit-Übungen „30 s“, bei Strecken „40 m“, mit Zusatzgewicht „24 × 40 m“. */
export function formatSet(s: Pick<SetEntry, 'kg' | 'reps'>, measure: Measure = 'reps'): string {
  if (s.kg === null && s.reps === null) return '–'
  if (measure !== 'reps') {
    const value = `${s.reps ?? 0}${MEASURE_UNIT[measure]}`
    return s.kg ? `${formatNumber(s.kg)} × ${value}` : value
  }
  return `${formatNumber(s.kg ?? 0)} × ${s.reps ?? 0}`
}
