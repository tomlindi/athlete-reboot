import { useEffect, useMemo, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { dateKey, formatDuration } from '../../core/dates'
import { GarminError, sleepScoreLabel, weekAverage } from '../../core/garmin'
import type { HealthDay } from '../../core/types'
import { formatNumber } from '../../core/workout'
import { LineChart } from '../components/LineChart'
import { Segmented } from '../components/Segmented'
import { useStore } from '../store'

const AUTO_SYNC_MS = 30 * 60_000
const DAY = 86_400_000
const dayFmt = new Intl.DateTimeFormat('de-DE', { weekday: 'long', day: 'numeric', month: 'long' })
const shortDate = new Intl.DateTimeFormat('de-DE', { day: 'numeric', month: 'numeric' })
const timeFmt = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' })
const time = (date: string) => new Date(`${date}T00:00:00`).getTime()
const duration = (minutes: number) => formatDuration(minutes * 60_000)

// Letzter automatischer Versuch, damit ein Fehler nicht bei jedem Tab-Wechsel neu auftritt
let lastAttempt = 0

/** Erholung: Schlaf, Body Battery, HRV, Ruhepuls und mehr von der Garmin-Uhr. */
export function RecoveryTab({ onConnect }: { onConnect: () => void }) {
  const { data } = useStore()
  const latest = data.health[data.health.length - 1]

  if (!data.garmin && !latest) {
    return (
      <section className="card glass recovery">
        <h2 className="card-title">Garmin verbinden</h2>
        <p className="card-text">Hier siehst du Schlaf, Body Battery, HRV und Ruhepuls von deiner Uhr. Läufe, Radfahrten und Schwimmen landen automatisch im Verlauf.</p>
        <button className="button primary wide" onClick={onConnect}>
          Einrichten
        </button>
      </section>
    )
  }

  return (
    <div className="recovery">
      {data.garmin && <SyncRow />}
      {latest ? (
        <>
          <SleepCard days={data.health} />
          <BatteryCard days={data.health} />
          <DayCard day={latest} days={data.health} />
          <TrendCard days={data.health} />
        </>
      ) : (
        <section className="card glass">
          <p className="card-text">Garmin hat noch keine Werte geliefert. Trage die Uhr über Nacht und synchronisiere sie mit Garmin Connect.</p>
        </section>
      )}
    </div>
  )
}

function SyncRow() {
  const { data, syncGarmin } = useStore()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const lastSync = data.garmin?.lastSync

  async function sync() {
    lastAttempt = Date.now()
    setBusy(true)
    setError(null)
    try {
      await syncGarmin()
    } catch (err) {
      setError(err instanceof GarminError ? err.message : 'Der Abgleich hat nicht geklappt.')
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    if (Date.now() - Math.max(lastSync ?? 0, lastAttempt) > AUTO_SYNC_MS) void sync()
    // Nur beim Öffnen des Tabs
  }, [])

  const when = lastSync ? `${dateKey(lastSync) === dateKey(Date.now()) ? 'heute' : shortDate.format(lastSync)}, ${timeFmt.format(lastSync)} Uhr` : 'noch nie'
  return (
    <div className="sync-row">
      <p className={error ? 'field-error' : 'hint'} role="status">
        {error ?? `Abgeglichen: ${when}`}
      </p>
      <button className="button secondary small" disabled={busy} onClick={sync}>
        <RefreshCw className={busy ? 'spin' : ''} strokeWidth={2} aria-hidden="true" />
        {busy ? 'Lädt …' : 'Abgleichen'}
      </button>
    </div>
  )
}

const PHASES = [
  { key: 'deepMin', label: 'Tief', cls: 'deep' },
  { key: 'lightMin', label: 'Leicht', cls: 'light' },
  { key: 'remMin', label: 'REM', cls: 'rem' },
  { key: 'awakeMin', label: 'Wach', cls: 'awake' },
] as const

function dayTitle(date: string, todayLabel: string): string {
  return date === dateKey(Date.now()) ? todayLabel : dayFmt.format(time(date))
}

function SleepCard({ days }: { days: HealthDay[] }) {
  const day = [...days].reverse().find((d) => d.sleepMin)
  if (!day) return null
  const phases = PHASES.map((p) => ({ ...p, min: day[p.key] ?? 0 })).filter((p) => p.min > 0)
  const average = weekAverage(days, day.date, 'sleepMin')

  return (
    <section className="card glass">
      <div className="card-head">
        <div>
          <h2 className="card-title">Schlaf</h2>
          <p className="card-sub">{dayTitle(day.date, 'Letzte Nacht')}</p>
        </div>
        {day.sleepScore && (
          <p className="score">
            <strong>{day.sleepScore}</strong>
            <span>{sleepScoreLabel(day.sleepScore)}</span>
          </p>
        )}
      </div>
      <p className="hero-value">{duration(day.sleepMin!)}</p>
      {phases.length > 0 && (
        <>
          <div className="sleep-bar" aria-hidden="true">
            {phases.map((p) => (
              <span key={p.key} className={p.cls} style={{ flexGrow: p.min }} title={`${p.label}: ${duration(p.min)}`} />
            ))}
          </div>
          <ul className="sleep-legend">
            {phases.map((p) => (
              <li key={p.key}>
                <span className={`sleep-dot ${p.cls}`} aria-hidden="true" />
                <span>{p.label}</span>
                <strong>{duration(p.min)}</strong>
              </li>
            ))}
          </ul>
        </>
      )}
      {(day.napMin || average !== null) && (
        <p className="hint">
          {[day.napMin ? `Dazu ${duration(day.napMin)} Nickerchen` : '', average !== null ? `Ø der 7 Tage davor: ${duration(average)}` : ''].filter(Boolean).join(' · ')}
        </p>
      )}
    </section>
  )
}

function BatteryCard({ days }: { days: HealthDay[] }) {
  const day = [...days].reverse().find((d) => d.batteryMax !== undefined)
  if (!day) return null
  const isToday = day.date === dateKey(Date.now())
  const value = (isToday ? day.batteryNow : undefined) ?? day.batteryMax!
  const low = day.batteryMin ?? 0

  return (
    <section className="card glass">
      <div className="card-head">
        <div>
          <h2 className="card-title">Body Battery</h2>
          <p className="card-sub">{isToday ? 'Beim letzten Abgleich' : `Höchstwert, ${dayFmt.format(time(day.date))}`}</p>
        </div>
        <p className="hero-value">{value}</p>
      </div>
      <div className="battery" role="img" aria-label={`Body Battery ${value} von 100, Tagesspanne ${low} bis ${day.batteryMax}`}>
        <div style={{ width: `${value}%` }} />
      </div>
      <p className="hint">
        Tagesspanne {low} bis {day.batteryMax}
      </p>
    </section>
  )
}

type Metric = Exclude<keyof HealthDay, 'date'>

function DayCard({ day, days }: { day: HealthDay; days: HealthDay[] }) {
  const range = day.hrvLow && day.hrvHigh ? `normal ${day.hrvLow}–${day.hrvHigh}` : undefined
  const tiles: { key: Metric; label: string; unit: string; note?: string; running?: boolean }[] = [
    { key: 'hrv', label: 'HRV nachts', unit: 'ms', note: range },
    { key: 'restingHr', label: 'Ruhepuls', unit: 'bpm' },
    { key: 'stress', label: 'Stress Ø', unit: '' },
    { key: 'steps', label: 'Schritte', unit: '', running: true },
    { key: 'activeKcal', label: 'Aktive Kalorien', unit: 'kcal', running: true },
  ]
  const isToday = day.date === dateKey(Date.now())
  const shown = tiles.filter((t) => day[t.key] !== undefined)
  if (shown.length === 0) return null

  return (
    <section className="card glass">
      <h2 className="card-title">{dayTitle(day.date, 'Heute')}</h2>
      <div className="stat-row two">
        {shown.map((t) => {
          const average = weekAverage(days, day.date, t.key)
          // Schritte und Kalorien laufen heute noch: kein Vergleich mit ganzen Tagen
          const compare = average !== null && !(t.running && isToday) ? `Ø 7 Tage: ${formatNumber(Math.round(average))}` : undefined
          return (
            <div className="stat" key={t.key}>
              <span className="stat-label">{t.label}</span>
              <span className="stat-value">
                {formatNumber(Math.round(day[t.key]!))}
                {t.unit && <small> {t.unit}</small>}
              </span>
              {(t.note ?? compare) && <span className="stat-label">{t.note ?? compare}</span>}
            </div>
          )
        })}
      </div>
    </section>
  )
}

const TRENDS = {
  sleepMin: { label: 'Schlaf', name: 'Schlafdauer', factor: 1 / 60, format: (v: number) => duration(v * 60), tick: (v: number) => `${formatNumber(v)} h` },
  hrv: { label: 'HRV', name: 'HRV in der Nacht', factor: 1, format: (v: number) => `${Math.round(v)} ms`, tick: (v: number) => formatNumber(v) },
  restingHr: { label: 'Ruhepuls', name: 'Ruhepuls', factor: 1, format: (v: number) => `${Math.round(v)} bpm`, tick: (v: number) => formatNumber(v) },
  batteryMax: { label: 'Battery', name: 'Body Battery, Höchstwert des Tages', factor: 1, format: (v: number) => String(Math.round(v)), tick: (v: number) => formatNumber(v) },
}

function TrendCard({ days }: { days: HealthDay[] }) {
  const [metric, setMetric] = useState<keyof typeof TRENDS>('sleepMin')
  const t = TRENDS[metric]
  const to = time(dateKey(Date.now()))
  const from = time(dateKey(to - 29 * DAY))
  const points = useMemo(
    () => days.filter((d) => d[metric] !== undefined && time(d.date) >= from).map((d) => ({ t: time(d.date), v: d[metric]! * t.factor })),
    [days, metric, from, t],
  )

  return (
    <section className="card glass">
      <h2 className="card-title">Letzte 30 Tage</h2>
      <Segmented
        label="Wert"
        value={metric}
        onChange={setMetric}
        options={(Object.keys(TRENDS) as (keyof typeof TRENDS)[]).map((value) => ({ value, label: TRENDS[value].label }))}
      />
      {points.length < 2 ? (
        <p className="empty-text">{t.name}: Ab zwei Messungen siehst du hier den Verlauf.</p>
      ) : (
        <LineChart key={metric} points={points} from={from} to={to} label={t.name} formatValue={t.format} formatTick={t.tick} formatDate={(d) => shortDate.format(d)} listLabel="Alle Werte als Liste" />
      )}
    </section>
  )
}
