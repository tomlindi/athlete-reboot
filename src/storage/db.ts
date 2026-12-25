import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import { markTimedEntries, mergeDefaultExercises } from '../core/exercises'
import { DEFAULT_SETTINGS, type Backup, type Exercise, type GarminConnection, type HealthDay, type Plan, type Program, type RestDay, type Settings, type Workout } from '../core/types'

// Speicher-Schicht: alle Daten liegen auf dem Gerät in IndexedDB.
// Die App spricht nur über diese Funktionen mit dem Speicher, damit er später austauschbar ist.

interface AthleteDB extends DBSchema {
  exercises: { key: string; value: Exercise }
  workouts: { key: string; value: Workout; indexes: { startedAt: number } }
  restDays: { key: string; value: RestDay }
  settings: { key: string; value: Settings }
  plans: { key: string; value: Plan }
  programs: { key: string; value: Program }
  health: { key: string; value: HealthDay }
  garmin: { key: string; value: GarminConnection | string[] }
}

const DB_NAME = 'athlete-reboot'
const SETTINGS_KEY = 'app'
const GARMIN_KEY = 'verbindung'
const GARMIN_IGNORED = 'geloescht'

let dbPromise: Promise<IDBPDatabase<AthleteDB>> | null = null

function db() {
  // Version 2 (Schritt 7) ergänzt die Pläne, Version 3 (0.11) die Programme, Version 4 (0.15) Garmin. Vorhandene Daten bleiben erhalten.
  dbPromise ??= openDB<AthleteDB>(DB_NAME, 4, {
    upgrade(d, oldVersion) {
      if (oldVersion < 1) {
        d.createObjectStore('exercises', { keyPath: 'id' })
        const w = d.createObjectStore('workouts', { keyPath: 'id' })
        w.createIndex('startedAt', 'startedAt')
        d.createObjectStore('restDays', { keyPath: 'date' })
        d.createObjectStore('settings')
      }
      if (oldVersion < 2) {
        d.createObjectStore('plans', { keyPath: 'id' })
      }
      if (oldVersion < 3) {
        d.createObjectStore('programs', { keyPath: 'id' })
      }
      if (oldVersion < 4) {
        d.createObjectStore('health', { keyPath: 'date' })
        d.createObjectStore('garmin')
      }
    },
  })
  return dbPromise
}

export interface AppData {
  exercises: Exercise[]
  workouts: Workout[]
  restDays: RestDay[]
  plans: Plan[]
  programs: Program[]
  /** Nach Datum sortiert */
  health: HealthDay[]
  garmin: GarminConnection | null
  /** Gelöschte Garmin-Einheiten, damit der Abgleich sie nicht zurückholt */
  garminIgnored: string[]
  settings: Settings
}

/** Lädt alles beim Start. Fehlende Standard-Übungen werden ergänzt. */
export async function loadAll(): Promise<AppData> {
  const d = await db()
  const [storedExercises, workouts, restDays, plans, programs, settings, health, garmin, garminIgnored] = await Promise.all([
    d.getAll('exercises'),
    d.getAll('workouts'),
    d.getAll('restDays'),
    d.getAll('plans'),
    d.getAll('programs'),
    d.get('settings', SETTINGS_KEY),
    d.getAll('health'),
    d.get('garmin', GARMIN_KEY),
    d.get('garmin', GARMIN_IGNORED),
  ])
  const exercises = mergeDefaultExercises(storedExercises)
  const changedExercises = exercises.filter((e, i) => e !== storedExercises[i])
  if (changedExercises.length > 0) {
    const tx = d.transaction('exercises', 'readwrite')
    await Promise.all([...changedExercises.map((e) => tx.store.put(e)), tx.done])
  }
  const changedWorkouts = markTimedEntries(workouts, exercises)
  if (changedWorkouts.length > 0) {
    const tx = d.transaction('workouts', 'readwrite')
    await Promise.all([...changedWorkouts.map((w) => tx.store.put(w)), tx.done])
  }
  const byId = new Map(changedWorkouts.map((w) => [w.id, w]))
  plans.sort((a, b) => a.order - b.order)
  return {
    exercises,
    workouts: workouts.map((w) => byId.get(w.id) ?? w),
    restDays,
    plans,
    programs: programs.sort((a, b) => a.startDate.localeCompare(b.startDate)),
    health,
    garmin: (garmin as GarminConnection | undefined) ?? null,
    garminIgnored: (garminIgnored as string[] | undefined) ?? [],
    settings: { ...DEFAULT_SETTINGS, ...settings },
  }
}

export async function saveWorkout(w: Workout) {
  await (await db()).put('workouts', w)
}

export async function deleteWorkout(id: string) {
  await (await db()).delete('workouts', id)
}

export async function saveExercise(e: Exercise) {
  await (await db()).put('exercises', e)
}

export async function savePlan(p: Plan) {
  await (await db()).put('plans', p)
}

export async function deletePlan(id: string) {
  await (await db()).delete('plans', id)
}

export async function saveProgram(p: Program) {
  await (await db()).put('programs', p)
}

export async function deleteProgram(id: string) {
  await (await db()).delete('programs', id)
}

/** Fügt importierte Daten hinzu, ohne Vorhandenes zu löschen. Ganz oder gar nicht. */
export async function putMany(data: { exercises: Exercise[]; plans: Plan[]; workouts: Workout[] }) {
  const d = await db()
  const tx = d.transaction(['exercises', 'plans', 'workouts'], 'readwrite')
  await Promise.all([
    ...data.exercises.map((e) => tx.objectStore('exercises').put(e)),
    ...data.plans.map((p) => tx.objectStore('plans').put(p)),
    ...data.workouts.map((w) => tx.objectStore('workouts').put(w)),
    tx.done,
  ])
}

/** Speichert einen Garmin-Abgleich. Ganz oder gar nicht. */
export async function saveGarminSync(connection: GarminConnection, health: HealthDay[], workouts: Workout[]) {
  const d = await db()
  const tx = d.transaction(['garmin', 'health', 'workouts'], 'readwrite')
  await Promise.all([
    tx.objectStore('garmin').put(connection, GARMIN_KEY),
    ...health.map((h) => tx.objectStore('health').put(h)),
    ...workouts.map((w) => tx.objectStore('workouts').put(w)),
    tx.done,
  ])
}

export async function deleteGarminConnection() {
  await (await db()).delete('garmin', GARMIN_KEY)
}

export async function saveGarminIgnored(ids: string[]) {
  await (await db()).put('garmin', ids, GARMIN_IGNORED)
}

export async function setRestDay(date: string, isRest: boolean) {
  const d = await db()
  if (isRest) await d.put('restDays', { date })
  else await d.delete('restDays', date)
}

export async function saveSettings(s: Settings) {
  await (await db()).put('settings', s, SETTINGS_KEY)
}

/** Ersetzt alle Daten durch ein Backup. Läuft in einer Transaktion: ganz oder gar nicht. */
export async function replaceAll(b: Backup) {
  const d = await db()
  const tx = d.transaction(['exercises', 'workouts', 'restDays', 'plans', 'programs', 'health', 'settings'], 'readwrite')
  await Promise.all([
    tx.objectStore('exercises').clear(),
    tx.objectStore('workouts').clear(),
    tx.objectStore('restDays').clear(),
    tx.objectStore('plans').clear(),
    tx.objectStore('programs').clear(),
    // Ältere Backups kennen keine Garmin-Werte: vorhandene dann behalten
    ...(b.health ? [tx.objectStore('health').clear()] : []),
  ])
  await Promise.all([
    ...b.plans.map((p) => tx.objectStore('plans').put(p)),
    ...(b.programs ?? []).map((p) => tx.objectStore('programs').put(p)),
    ...(b.health ?? []).map((h) => tx.objectStore('health').put(h)),
    ...mergeDefaultExercises(b.exercises).map((e) => tx.objectStore('exercises').put(e)),
    ...b.workouts.map((w) => tx.objectStore('workouts').put(w)),
    ...b.restDays.map((r) => tx.objectStore('restDays').put(r)),
    tx.objectStore('settings').put({ ...DEFAULT_SETTINGS, ...b.settings }, SETTINGS_KEY),
  ])
  await tx.done
}

/** Bittet den Browser, die Daten nicht automatisch zu löschen. */
export async function requestPersistence() {
  try {
    if (navigator.storage?.persist && !(await navigator.storage.persisted())) {
      await navigator.storage.persist()
    }
  } catch {
    // Nicht überall verfügbar. Der JSON-Export bleibt die Absicherung.
  }
}
