import { describe, expect, it } from 'vitest'
import { dayStatus, latestRecovery, todaySessions, weekOverview } from './home'
import type { Program, Workout } from './types'

// Freitag, 9. Januar 2026, 12 Uhr
const NOW = new Date(2026, 0, 9, 12).getTime()
const at = (day: number, hour = 10) => new Date(2026, 0, day, hour).getTime()
const gym = (day: number, over: Partial<Workout> = {}): Workout => ({ id: `w${day}`, type: 'gym', title: 'Push', startedAt: at(day), endedAt: at(day, 11), exercises: [], ...over })
const program: Program = {
  id: 'p',
  name: 'Dunken',
  startDate: '2026-01-05',
  weeks: 4,
  days: [
    { weekday: 0, planId: 'a' },
    { weekday: 4, planId: 'b' },
    { weekday: 6, planId: 'c' },
  ],
  rules: { gymExtraSet: false, cardioProgress: true },
}

describe('todaySessions', () => {
  it('zeigt die heutige Einheit und die nächste offene', () => {
    const r = todaySessions([program], [], NOW)
    expect(r.today).toMatchObject([{ planId: 'b', status: 'today', programId: 'p', week: 1 }])
    expect(r.next?.planId).toBe('c')
  })

  it('zeigt eine erledigte Einheit weiter als erledigt', () => {
    const done = gym(9, { program: { programId: 'p', week: 1, weekday: 4 } })
    expect(todaySessions([program], [done], NOW).today[0].status).toBe('done')
  })

  it('ignoriert Programme, die noch nicht laufen oder vorbei sind', () => {
    const r = todaySessions([{ ...program, startDate: '2026-01-12' }, { ...program, startDate: '2025-11-03' }], [], NOW)
    expect(r).toEqual({ today: [], next: null })
  })
})

describe('weekOverview', () => {
  it('markiert Trainings, Ruhetage und geplante Tage von Montag bis Sonntag', () => {
    const { days, time } = weekOverview(
      { workouts: [gym(6, { rating: 'good' }), gym(7, { endedAt: undefined }), gym(2)], restDays: [{ date: '2026-01-08' }], programs: [program] },
      NOW,
    )
    expect(days.map((d) => d.day)).toEqual([5, 6, 7, 8, 9, 10, 11])
    expect(days.map((d) => d.mark)).toEqual(['', 'good', '', 'rest', '', '', ''])
    // Der verpasste Montag gilt nicht mehr als geplant
    expect(days.filter((d) => d.planned).map((d) => d.day)).toEqual([9, 11])
    expect(days.find((d) => d.isToday)?.day).toBe(9)
    // Laufendes Training und Vorwoche zählen nicht
    expect(time).toBe(3_600_000)
  })
})

describe('dayStatus', () => {
  it('unterscheidet Ausdauer und Training ohne Bewertung', () => {
    expect(dayStatus([gym(6, { type: 'cardio' })], false)).toBe('cardio')
    expect(dayStatus([gym(6)], true)).toBe('done')
  })
})

describe('latestRecovery', () => {
  it('überspringt Tage, an denen nur Schritte da sind', () => {
    expect(latestRecovery([{ date: '2026-01-08', sleepMin: 450 }, { date: '2026-01-09', steps: 900 }])?.date).toBe('2026-01-08')
    expect(latestRecovery([])).toBeNull()
  })
})
