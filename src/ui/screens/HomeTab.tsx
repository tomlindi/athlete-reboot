import { Activity, ChevronRight, Feather, Flame, Play } from 'lucide-react'
import { cardioSummary } from '../../core/cardio'
import { planSetCount } from '../../core/plans'
import { LEVEL_TEXT, readiness } from '../../core/readiness'
import { dateKey, formatDuration, shortDuration } from '../../core/dates'
import { sleepScoreLabel, weekAverage } from '../../core/garmin'
import { latestRecovery, todaySessions, weekOverview, type DayMark } from '../../core/home'
import { isLighter, planForWeek, withLighterWeek, WEEKDAYS_LONG, WEEKDAYS_SHORT } from '../../core/program'
import { weekComparison } from '../../core/progress'
import type { HealthDay } from '../../core/types'
import { summarize } from '../../core/workout'
import { GarminSyncRow } from '../components/GarminSyncRow'
import { useStore } from '../store'
import { DayRow } from './ProgramsView'
import { Stat } from './WorkoutScreen'

const dayFmt = new Intl.DateTimeFormat('de-DE', { weekday: 'long', day: 'numeric', month: 'long' })

interface Props {
  onOpenTraining: () => void
  onOpenHistory: () => void
  onOpenRecovery: () => void
  onConnect: () => void
}

/** Startbildschirm: was heute ansteht, wie erholt der Körper ist und wie die Woche läuft. */
export function HomeTab({ onOpenTraining, onOpenHistory, onOpenRecovery, onConnect }: Props) {
  return (
    <>
      <ReadinessCard />
      <TodayCard onOpenTraining={onOpenTraining} />
      <RecoveryCard onOpen={onOpenRecovery} onConnect={onConnect} />
      <WeekCard onOpen={onOpenHistory} />
      <LastWorkout onOpen={onOpenHistory} />
    </>
  )
}

const LEVEL_ICON = { go: Flame, normal: Activity, easy: Feather }

/** Tagesform mit Begründung. Ohne Werte der letzten Nacht erscheint sie nicht. */
function ReadinessCard() {
  const { data } = useStore()
  const r = readiness(data.health, data.workouts)
  if (!r) return null
  const Icon = LEVEL_ICON[r.level]
  return (
    <section className={`card glass readiness ${r.level}`}>
      <span className="readiness-icon" aria-hidden="true">
        <Icon strokeWidth={2.2} />
      </span>
      <div>
        <h2 className="card-sub">Tagesform</h2>
        <p className="readiness-level">{LEVEL_TEXT[r.level]}</p>
        <p className="card-sub">{r.reasons.join(' · ')}</p>
      </div>
    </section>
  )
}

function TodayCard({ onOpenTraining }: { onOpenTraining: () => void }) {
  const { data, active, startProgramDay } = useStore()

  if (active) {
    return (
      <section className="card glass home-card">
        <h2 className="card-title">Training läuft</h2>
        <span className="row-title">{active.title}</span>
        <button className="button primary wide" onClick={onOpenTraining}>
          <Play strokeWidth={2.4} aria-hidden="true" />
          Fortsetzen
        </button>
      </section>
    )
  }

  const { today, next } = todaySessions(data.programs, data.workouts)
  const plan = (id: string) => data.plans.find((p) => p.id === id)
  const isRest = data.restDays.some((r) => r.date === dateKey(Date.now()))
  const open = today.some((s) => s.status === 'today')
  const easyDay = readiness(data.health, data.workouts)?.level === 'easy'
  // An schwachen Tagen: dieselbe Einheit mit weniger Umfang. Entfällt, wenn die Woche schon leichter ist.
  const lighter = !easyDay
    ? []
    : today.flatMap((s) => {
        const program = data.programs.find((p) => p.id === s.programId)
        const base = plan(s.planId)
        if (s.status !== 'today' || !program || !base || isLighter(program, s.week)) return []
        const full = planSetCount(planForWeek(base, program, s.week))
        const less = planSetCount(planForWeek(base, withLighterWeek(program, s.week), s.week))
        if (base.kind !== 'cardio' && less >= full) return []
        return [{ s, name: base.name, note: base.kind === 'cardio' ? 'kürzer' : `${less} statt ${full} Sätze` }]
      })

  return (
    <section className="card glass home-card">
      <h2 className="card-title">Heute</h2>
      {today.length > 0 ? (
        <ul className="program-days">
          {today.map((s) => (
            <DayRow
              key={`${s.programId}-${s.weekday}`}
              day={s}
              name={plan(s.planId)?.name ?? 'Gelöschter Plan'}
              disabled={!plan(s.planId)}
              onStart={() => startProgramDay(s.programId, s.week, s.weekday)}
            />
          ))}
        </ul>
      ) : (
        <p className="card-text">{isRest ? 'Heute ist Rest Day.' : 'Für heute ist nichts geplant.'}</p>
      )}
      {lighter.map(({ s, name, note }) => (
        <button
          key={`${s.programId}-${s.weekday}`}
          className="button secondary wide"
          onClick={() => startProgramDay(s.programId, s.week, s.weekday, true)}
          aria-label={`${name} leichter starten, ${note}`}
        >
          <Feather strokeWidth={2} aria-hidden="true" />
          {lighter.length > 1 ? `${name} leichter` : 'Leichter starten'}
          <small>{note}</small>
        </button>
      ))}
      {!open && next && (
        <p className="hint">
          Als Nächstes: {WEEKDAYS_LONG[next.weekday]}, {plan(next.planId)?.name ?? 'Gelöschter Plan'}
        </p>
      )}
      {today.length === 0 && (
        <button className="button secondary wide" onClick={onOpenTraining}>
          Training auswählen
        </button>
      )}
    </section>
  )
}

function RecoveryCard({ onOpen, onConnect }: { onOpen: () => void; onConnect: () => void }) {
  const { data } = useStore()
  const day = latestRecovery(data.health)

  if (!data.garmin && !day) {
    return (
      <section className="card glass home-card home-recovery">
        <h2 className="card-title">Erholung</h2>
        <p className="card-text">Verbinde deine Garmin-Uhr, dann siehst du hier Schlaf, Body Battery, HRV und Ruhepuls.</p>
        <button className="button secondary wide" onClick={onConnect}>
          Garmin verbinden
        </button>
      </section>
    )
  }

  return (
    <section className="card glass home-card home-recovery">
      <CardLink title="Erholung" sub={day ? (day.date === dateKey(Date.now()) ? 'Heute' : `Stand: ${dayFmt.format(new Date(`${day.date}T00:00:00`))}`) : undefined} onOpen={onOpen} />
      {day ? <RecoveryStats day={day} days={data.health} /> : <p className="card-text">Garmin hat noch keine Werte geliefert.</p>}
      {data.garmin && <GarminSyncRow />}
    </section>
  )
}

function RecoveryStats({ day, days }: { day: HealthDay; days: HealthDay[] }) {
  const isToday = day.date === dateKey(Date.now())
  const average = (key: 'sleepMin' | 'restingHr', format: (v: number) => string) => {
    const v = weekAverage(days, day.date, key)
    return v === null ? undefined : `Ø 7 Tage: ${format(v)}`
  }
  const duration = (min: number) => shortDuration(min * 60_000)
  const battery = (isToday ? day.batteryNow : undefined) ?? day.batteryMax

  const tiles = [
    day.sleepMin && {
      label: 'Schlaf',
      value: duration(day.sleepMin),
      note: day.sleepScore ? `${day.sleepScore} · ${sleepScoreLabel(day.sleepScore)}` : average('sleepMin', duration),
    },
    battery && {
      label: 'Body Battery',
      value: String(battery),
      note: battery === day.batteryMax ? 'Höchstwert' : day.batteryMax && `Höchstwert ${day.batteryMax}`,
    },
    day.hrv && {
      label: 'HRV nachts',
      value: String(Math.round(day.hrv)),
      unit: 'ms',
      note: day.hrvLow && day.hrvHigh ? `normal ${day.hrvLow}–${day.hrvHigh}` : undefined,
    },
    day.restingHr && {
      label: 'Ruhepuls',
      value: String(Math.round(day.restingHr)),
      unit: 'bpm',
      note: average('restingHr', (v) => String(Math.round(v))),
    },
  ].filter((t) => !!t)

  return (
    <div className="stat-row two">
      {tiles.map((t) => (
        <div className="stat" key={t.label}>
          <span className="stat-label">{t.label}</span>
          <span className="stat-value">
            {t.value}
            {t.unit && <small> {t.unit}</small>}
          </span>
          {t.note && <span className="stat-label">{t.note}</span>}
        </div>
      ))}
    </div>
  )
}

const MARK_LABEL: Record<DayMark, string> = {
  good: 'gutes Training',
  meh: 'nicht so gutes Training',
  cardio: 'Ausdauer',
  done: 'Training ohne Bewertung',
  rest: 'Rest Day',
  '': 'kein Training',
}

function WeekCard({ onOpen }: { onOpen: () => void }) {
  const { data } = useStore()
  const { days, time } = weekOverview(data)
  const { current } = weekComparison(data.workouts)

  return (
    <section className="card glass home-card">
      <CardLink title="Diese Woche" onOpen={onOpen} />
      <ul className="week-strip">
        {days.map((d, i) => (
          <li key={d.key}>
            <span className="calendar-weekday" aria-hidden="true">
              {WEEKDAYS_SHORT[i]}
            </span>
            <span
              className={`calendar-day ${d.mark} ${d.planned ? 'planned' : ''} ${d.isToday ? 'today' : ''}`}
              role="img"
              aria-label={`${WEEKDAYS_LONG[i]}: ${d.planned ? 'Training geplant' : MARK_LABEL[d.mark]}`}
            >
              {d.day}
            </span>
          </li>
        ))}
      </ul>
      <div className="stat-row">
        <Stat value={String(current.trainings)} label={current.trainings === 1 ? 'Training' : 'Trainings'} />
        <Stat value={shortDuration(time)} label="Zeit" />
        <Stat value={String(current.sets)} label={current.sets === 1 ? 'Satz' : 'Sätze'} />
      </div>
    </section>
  )
}

function LastWorkout({ onOpen }: { onOpen: () => void }) {
  const { data } = useStore()
  const last = data.workouts.filter((w) => w.endedAt !== undefined).sort((a, b) => b.startedAt - a.startedAt)[0]
  if (!last) return null

  return (
    <section className="list-section">
      <h3 className="list-heading">Letztes Training</h3>
      <ul className="list glass">
        <li>
          <button className="list-row two-line" onClick={onOpen}>
            <span className={`rating-dot ${last.type === 'cardio' ? 'cardio' : (last.rating ?? '')}`} aria-hidden="true" />
            <span className="row-main">
              <span className="row-title">{last.title}</span>
              <span className="row-sub">
                {dayFmt.format(last.startedAt)} ·{' '}
                {last.type === 'cardio' ? cardioSummary(last, formatDuration) : `${formatDuration(last.endedAt! - last.startedAt)} · ${summarize(last).sets} Sätze`}
              </span>
            </span>
            <ChevronRight className="chevron" strokeWidth={2} aria-hidden="true" />
          </button>
        </li>
      </ul>
    </section>
  )
}

/** Kartentitel, der in den passenden Tab führt. */
function CardLink({ title, sub, onOpen }: { title: string; sub?: string; onOpen: () => void }) {
  return (
    <button className="card-link" onClick={onOpen}>
      <span>
        <span className="card-title">{title}</span>
        {sub && <span className="card-sub">{sub}</span>}
      </span>
      <ChevronRight className="chevron" strokeWidth={2} aria-hidden="true" />
    </button>
  )
}
