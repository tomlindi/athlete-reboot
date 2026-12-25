import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createBackup, parseBackup } from '../core/backup'
import { newId } from '../core/ids'
import { mergeLifeDashboard, parseLifeDashboardExport, type ImportResult } from '../core/lifeDashboard'
import { reorderPlans, workoutFromPlan } from '../core/plans'
import { createWorkout, finishWorkout } from '../core/workout'
import { measureOf } from '../core/measure'
import { finishCardio, manualCardio, startCardio, type CardioInput } from '../core/cardio'
import { startCardioPlan } from '../core/cardioPlan'
import type { Background, Backup, Exercise, GarminConnection, Measure, MuscleGroup, Plan, Program, Rating, Settings, Sport, Workout } from '../core/types'
import { lighterPlan, startProgramSession, withLighterWeek } from '../core/program'
import type { ImportPreview } from '../core/planImport'
import { fetchGarmin, mergeActivities, mergeHealth, parseHealth } from '../core/garmin'
import * as db from '../storage/db'

// Zentraler Zustand der App. Jede Änderung wird sofort auf dem Gerät gespeichert,
// damit ein laufendes Training auch das Schließen der App übersteht.

export interface GarminSyncResult {
  added: number
  completed: number
  unsupported: number
  problems: number
}

interface Store {
  data: db.AppData
  active: Workout | undefined
  exerciseById: Map<string, Exercise>
  notice: string | null
  dismissNotice: () => void
  startWorkout: () => void
  startCardio: (sport: Sport) => void
  finishCardio: (input: CardioInput) => void
  addCardio: (input: CardioInput, startedAt: number) => void
  /** `lighter` = weniger Sätze bzw. kürzer, der Plan selbst bleibt gleich */
  startPlan: (planId: string, lighter?: boolean) => void
  savePlan: (plan: Plan) => void
  saveProgram: (p: Program) => void
  /** Geprüfte Pläne, Programme und neue Übungen hinzufügen */
  importPlans: (r: ImportPreview) => void
  deleteProgram: (id: string) => void
  startProgramDay: (programId: string, week: number, weekday: number, lighter?: boolean) => void
  /** Reihenfolge nach dem Ziehen in einer gefilterten Planliste */
  reorderPlans: (groupIds: string[], from: number, to: number) => void
  deletePlan: (id: string) => void
  importLifeDashboard: (text: string) => Promise<ImportResult>
  /** Holt neue Garmin-Daten. Mit `connection` wird eine neue Verbindung geprüft und erst bei Erfolg gespeichert. */
  syncGarmin: (connection?: GarminConnection) => Promise<GarminSyncResult>
  disconnectGarmin: () => void
  updateActive: (fn: (w: Workout) => Workout) => void
  finishActive: (rating: Rating) => void
  discardActive: () => void
  deleteWorkout: (id: string) => void
  toggleRestDay: (date: string) => void
  addExercise: (name: string, group: MuscleGroup, measure?: Measure) => Exercise
  setExerciseHidden: (id: string, hidden: boolean) => void
  setBackground: (bg: Background) => void
  updateSettings: (patch: Partial<Settings>) => void
  exportBackup: () => Backup
  importBackup: (text: string) => Promise<Backup>
}

const StoreContext = createContext<Store | null>(null)

export function useStore(): Store {
  const s = useContext(StoreContext)
  if (!s) throw new Error('useStore außerhalb von StoreProvider')
  return s
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<db.AppData | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  // Die Referenz ist die aktuelle Wahrheit, auch wenn mehrere Änderungen vor dem nächsten Rendern kommen.
  const ref = useRef<db.AppData | null>(null)

  const syncing = useRef<Promise<GarminSyncResult> | null>(null)

  useEffect(() => {
    db.loadAll()
      .then((d) => {
        ref.current = d
        setData(d)
        db.requestPersistence()
      })
      .catch(() => setLoadError('Deine Daten konnten nicht geladen werden. Schließe die App und öffne sie erneut.'))
  }, [])

  // Hintergrund-Variante am <html>-Element setzen
  useEffect(() => {
    if (data) document.documentElement.dataset.bg = data.settings.background
  }, [data?.settings.background])

  const apply = useCallback((next: db.AppData) => {
    ref.current = next
    setData(next)
  }, [])

  const report = useCallback(() => {
    setNotice('Speichern hat nicht geklappt. Deine letzte Änderung ist eventuell verloren. Prüfe, ob auf dem iPhone genug Speicher frei ist.')
  }, [])

  const putWorkout = useCallback(
    (w: Workout) => {
      const d = ref.current!
      const exists = d.workouts.some((x) => x.id === w.id)
      apply({ ...d, workouts: exists ? d.workouts.map((x) => (x.id === w.id ? w : x)) : [...d.workouts, w] })
      db.saveWorkout(w).catch(report)
    },
    [apply, report],
  )

  const store = useMemo<Store | null>(() => {
    if (!data) return null
    const active = data.workouts.find((w) => w.endedAt === undefined)
    const exerciseById = new Map(data.exercises.map((e) => [e.id, e]))
    const current = () => ref.current!
    const currentActive = () => current().workouts.find((w) => w.endedAt === undefined)

    return {
      data,
      active,
      exerciseById,
      notice,
      dismissNotice: () => setNotice(null),

      startWorkout() {
        if (currentActive()) return
        putWorkout(createWorkout())
      },

      startCardio(sport) {
        if (currentActive()) return
        putWorkout(startCardio(sport))
      },

      finishCardio(input) {
        const a = currentActive()
        if (a?.type === 'cardio') putWorkout(finishCardio(a, input))
      },

      addCardio(input, startedAt) {
        putWorkout(manualCardio(input, startedAt))
      },

      startPlan(planId, lighter = false) {
        if (currentActive()) return
        const saved = current().plans.find((p) => p.id === planId)
        if (!saved) return
        const plan = lighter ? lighterPlan(saved) : saved
        if (plan.kind === 'cardio') putWorkout(startCardioPlan(plan))
        else putWorkout(workoutFromPlan(plan, current().workouts, Date.now(), (id) => measureOf(exerciseById.get(id))))
      },

      savePlan(plan) {
        const d = current()
        const exists = d.plans.some((x) => x.id === plan.id)
        apply({ ...d, plans: exists ? d.plans.map((x) => (x.id === plan.id ? plan : x)) : [...d.plans, plan] })
        db.savePlan(plan).catch(report)
      },

      reorderPlans(groupIds, from, to) {
        const d = current()
        const changed = reorderPlans(d.plans, groupIds, from, to)
        if (changed.length === 0) return
        const byId = new Map(changed.map((p) => [p.id, p]))
        apply({ ...d, plans: d.plans.map((p) => byId.get(p.id) ?? p).sort((a, b) => a.order - b.order) })
        for (const p of changed) db.savePlan(p).catch(report)
      },

      saveProgram(p) {
        const d = current()
        const exists = d.programs.some((x) => x.id === p.id)
        apply({ ...d, programs: exists ? d.programs.map((x) => (x.id === p.id ? p : x)) : [...d.programs, p] })
        db.saveProgram(p).catch(report)
      },

      importPlans(r) {
        const d = current()
        apply({
          ...d,
          exercises: [...d.exercises, ...r.newExercises],
          plans: [...d.plans, ...r.plans].sort((a, b) => a.order - b.order),
          programs: [...d.programs, ...r.programs],
        })
        db.putMany({ exercises: r.newExercises, plans: r.plans, workouts: [] }).catch(report)
        for (const p of r.programs) db.saveProgram(p).catch(report)
      },

      deleteProgram(id) {
        const d = current()
        apply({ ...d, programs: d.programs.filter((x) => x.id !== id) })
        db.deleteProgram(id).catch(report)
      },

      startProgramDay(programId, week, weekday, lighter = false) {
        if (currentActive()) return
        const d = current()
        const p = d.programs.find((x) => x.id === programId)
        const day = p?.days.find((x) => x.weekday === weekday)
        const plan = day && d.plans.find((x) => x.id === day.planId)
        if (!p || !plan) return
        putWorkout(startProgramSession(lighter ? withLighterWeek(p, week) : p, plan, week, weekday, d.workouts, Date.now(), (id) => measureOf(exerciseById.get(id))))
      },

      deletePlan(id) {
        const d = current()
        apply({ ...d, plans: d.plans.filter((x) => x.id !== id) })
        db.deletePlan(id).catch(report)
      },

      async importLifeDashboard(text) {
        const d = current()
        const result = mergeLifeDashboard(parseLifeDashboardExport(text), d)
        await db.putMany(result)
        apply({ ...d, exercises: result.exercises, plans: result.plans, workouts: result.workouts })
        return result
      },

      updateActive(fn) {
        const a = currentActive()
        if (a) putWorkout(fn(a))
      },

      finishActive(rating) {
        const a = currentActive()
        if (a) putWorkout(finishWorkout(a, rating))
      },

      discardActive() {
        const a = currentActive()
        if (!a) return
        const d = current()
        apply({ ...d, workouts: d.workouts.filter((w) => w.id !== a.id) })
        db.deleteWorkout(a.id).catch(report)
      },

      syncGarmin(connection) {
        const run = async () => {
          const c = connection ?? current().garmin
          if (!c) throw new Error('Keine Garmin-Verbindung')
          const now = Date.now()
          const raw = await fetchGarmin(c, now)
          // Stand nach dem Abruf nehmen: währenddessen kann sich etwas geändert haben
          const d = current()
          if (!connection && !d.garmin) throw new Error('Verbindung getrennt')
          const health = mergeHealth(d.health, parseHealth(raw))
          const { changed, ...counts } = mergeActivities(d.workouts, raw.aktivitaeten, d.garminIgnored)
          const byId = new Map(changed.map((w) => [w.id, w]))
          const known = new Set(d.workouts.map((w) => w.id))
          const garmin = { ...c, lastSync: now, vo2max: 'vo2max' in raw }
          apply({
            ...d,
            health,
            garmin,
            workouts: [...d.workouts.map((w) => byId.get(w.id) ?? w), ...changed.filter((w) => !known.has(w.id))],
          })
          await db.saveGarminSync(garmin, health, changed).catch(report)
          return { ...counts, problems: raw.probleme?.length ?? 0 }
        }
        // Nie zwei Abgleiche gleichzeitig, sonst entstehen doppelte Einheiten
        const next = (syncing.current ?? Promise.resolve()).catch(() => undefined).then(run)
        syncing.current = next
        return next
      },

      disconnectGarmin() {
        apply({ ...current(), garmin: null })
        db.deleteGarminConnection().catch(report)
      },

      deleteWorkout(id) {
        const d = current()
        const garminId = d.workouts.find((w) => w.id === id)?.garminId
        const garminIgnored = garminId ? [...d.garminIgnored, garminId] : d.garminIgnored
        apply({ ...d, garminIgnored, workouts: d.workouts.filter((w) => w.id !== id) })
        db.deleteWorkout(id).catch(report)
        if (garminId) db.saveGarminIgnored(garminIgnored).catch(report)
      },

      toggleRestDay(date) {
        const d = current()
        const isRest = d.restDays.some((r) => r.date === date)
        apply({ ...d, restDays: isRest ? d.restDays.filter((r) => r.date !== date) : [...d.restDays, { date }] })
        db.setRestDay(date, !isRest).catch(report)
      },

      addExercise(name, group, measure = 'reps') {
        const e: Exercise = { id: `eigen-${newId()}`, name: name.trim(), group, custom: true, ...(measure === 'time' ? { measure } : {}) }
        const d = current()
        apply({ ...d, exercises: [...d.exercises, e] })
        db.saveExercise(e).catch(report)
        return e
      },

      setExerciseHidden(id, hidden) {
        const d = current()
        const e = d.exercises.find((x) => x.id === id)
        if (!e) return
        const next = { ...e, hidden }
        apply({ ...d, exercises: d.exercises.map((x) => (x.id === id ? next : x)) })
        db.saveExercise(next).catch(report)
      },

      updateSettings(patch) {
        const d = current()
        const settings = { ...d.settings, ...patch }
        apply({ ...d, settings })
        db.saveSettings(settings).catch(report)
      },

      setBackground(background) {
        const d = current()
        const settings = { ...d.settings, background }
        apply({ ...d, settings })
        db.saveSettings(settings).catch(report)
      },

      exportBackup() {
        const d = current()
        return createBackup(d)
      },

      async importBackup(text) {
        const backup = parseBackup(text)
        await db.replaceAll(backup)
        apply(await db.loadAll())
        return backup
      },
    }
  }, [data, notice, apply, putWorkout, report])

  if (loadError) return <p className="load-error">{loadError}</p>
  if (!store) return null
  return <StoreContext.Provider value={store}>{children}</StoreContext.Provider>
}
