import { useEffect, useRef, useState } from 'react'
import { CalendarDays, Dumbbell, House, ListChecks, Moon, Settings, TrendingUp, type LucideIcon } from 'lucide-react'
import { HomeTab } from './screens/HomeTab'
import { HistoryTab } from './screens/HistoryTab'
import { PlansTab } from './screens/PlansTab'
import { ProgressTab } from './screens/ProgressTab'
import { RecoveryTab } from './screens/RecoveryTab'
import { SettingsSheet, type SettingsPage } from './screens/SettingsSheet'
import { TrainingStart } from './screens/TrainingTab'
import { WorkoutScreen } from './screens/WorkoutScreen'
import { CardioScreen } from './screens/CardioScreen'
import { StoreProvider, useStore } from './store'
import { playRestEnd } from './sound'
import { finishHold, stopRest } from '../core/workout'

type TabId = 'home' | 'training' | 'plans' | 'history' | 'progress' | 'recovery'

const TABS: { id: TabId; label: string; Icon: LucideIcon }[] = [
  { id: 'home', label: 'Home', Icon: House },
  { id: 'training', label: 'Training', Icon: Dumbbell },
  { id: 'plans', label: 'Pläne', Icon: ListChecks },
  { id: 'history', label: 'Verlauf', Icon: CalendarDays },
  { id: 'progress', label: 'Fortschritt', Icon: TrendingUp },
  { id: 'recovery', label: 'Erholung', Icon: Moon },
]

const dayFmt = new Intl.DateTimeFormat('de-DE', { weekday: 'long', day: 'numeric', month: 'long' })

export default function App() {
  return (
    <StoreProvider>
      <Shell />
    </StoreProvider>
  )
}

/**
 * Beendet die Pause, wenn die Zeit um ist, und spielt einmal den Ton.
 * Läuft unabhängig vom offenen Tab. War die App im Hintergrund, wird die Pause still beendet.
 */
function useRestEnd() {
  const { active, updateActive, data } = useStore()
  const endsAt = active?.rest?.endsAt
  const sound = data.settings.restSound
  const played = useRef<number | null>(null)

  useEffect(() => {
    if (!endsAt) return
    const fire = () => {
      if (played.current === endsAt) return
      played.current = endsAt
      const late = Date.now() - endsAt > 5000
      if (sound && !late && document.visibilityState === 'visible') playRestEnd()
      updateActive((w) => (w.rest?.endsAt === endsAt ? stopRest(w) : w))
    }
    const wait = endsAt - Date.now()
    if (wait <= 0) {
      fire()
      return
    }
    const id = setTimeout(fire, wait)
    const onVisible = () => {
      if (document.visibilityState === 'visible' && Date.now() >= endsAt) fire()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearTimeout(id)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [endsAt, sound, updateActive])
}

/**
 * Beendet den Countdown einer Zeit-Übung, wenn die Zeit um ist: Satz wird abgehakt, die Pause startet.
 * Ton wie am Ende der Pause. War die App im Hintergrund, passiert das still beim nächsten Öffnen.
 */
function useHoldEnd() {
  const { active, updateActive, data } = useStore()
  const endsAt = active?.hold?.endsAt
  const { restSound: sound, defaultRestSec } = data.settings
  const fired = useRef<number | null>(null)

  useEffect(() => {
    if (!endsAt) return
    const fire = () => {
      if (fired.current === endsAt) return
      fired.current = endsAt
      const late = Date.now() - endsAt > 5000
      if (sound && !late && document.visibilityState === 'visible') playRestEnd()
      // Mit dem Endzeitpunkt beenden, damit die volle Zeit zählt und die Pause ab dort läuft
      updateActive((w) => (w.hold?.endsAt === endsAt ? finishHold(w, defaultRestSec, endsAt) : w))
    }
    const wait = endsAt - Date.now()
    if (wait <= 0) {
      fire()
      return
    }
    const id = setTimeout(fire, wait)
    const onVisible = () => {
      if (document.visibilityState === 'visible' && Date.now() >= endsAt) fire()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearTimeout(id)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [endsAt, sound, defaultRestSec, updateActive])
}

/** Aktuelle Zeit, aufgefrischt sobald die App wieder in den Vordergrund kommt. Sonst stünde morgens noch der gestrige Tag da. */
function useNow(): number {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const onVisible = () => document.visibilityState === 'visible' && setNow(Date.now())
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [])
  return now
}

function Shell() {
  const { active, notice, dismissNotice } = useStore()
  useRestEnd()
  useHoldEnd()
  useNow()
  // Läuft beim Öffnen ein Training, direkt dorthin
  const [tab, setTab] = useState<TabId>(active ? 'training' : 'home')
  const [settings, setSettings] = useState<SettingsPage | null>(null)
  const current = TABS.find((t) => t.id === tab)!
  const showWorkout = tab === 'training' && active

  // Startet ein Training (z. B. aus dem Pläne-Tab), direkt zum Training wechseln
  const lastActiveId = useRef<string | undefined>(active?.id)
  useEffect(() => {
    if (active?.id && active.id !== lastActiveId.current) setTab('training')
    lastActiveId.current = active?.id
  }, [active?.id])

  return (
    <div className="app">
      <div className="backdrop" aria-hidden="true">
        <span />
      </div>

      {notice && (
        <div className="notice glass" role="alert">
          <p>{notice}</p>
          <button className="text-button strong" onClick={dismissNotice}>
            OK
          </button>
        </div>
      )}

      {showWorkout ? (
        active.type === 'cardio' ? <CardioScreen workout={active} /> : <WorkoutScreen workout={active} />
      ) : (
        <main className="screen">
          <header className="screen-header">
            <div>
              <p className="eyebrow">{dayFmt.format(Date.now())}</p>
              <h1 className="page-title">{current.label}</h1>
            </div>
            <button className="round-button glass" aria-label="Einstellungen" onClick={() => setSettings('main')}>
              <Settings strokeWidth={2} />
            </button>
          </header>

          {tab === 'home' && (
            <HomeTab
              onOpenTraining={() => setTab('training')}
              onOpenHistory={() => setTab('history')}
              onOpenRecovery={() => setTab('recovery')}
              onConnect={() => setSettings('garmin')}
            />
          )}
          {tab === 'training' && <TrainingStart onOpenHistory={() => setTab('history')} onOpenPlans={() => setTab('plans')} />}
          {tab === 'history' && <HistoryTab />}
          {tab === 'plans' && <PlansTab />}
          {tab === 'progress' && <ProgressTab />}
          {tab === 'recovery' && <RecoveryTab onConnect={() => setSettings('garmin')} />}
        </main>
      )}

      <nav className="dock glass" role="tablist" aria-label="Bereiche">
        {TABS.map(({ id, label, Icon }) => (
          <button key={id} className="dock-item" role="tab" aria-selected={id === tab} onClick={() => setTab(id)}>
            <Icon strokeWidth={id === tab ? 2.3 : 2} />
            <span>{label}</span>
            {id === 'training' && active && id !== tab && <span className="dock-badge" aria-label="Training läuft" />}
          </button>
        ))}
      </nav>

      <SettingsSheet start={settings} onClose={() => setSettings(null)} />
    </div>
  )
}
