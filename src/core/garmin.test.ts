import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchGarmin, garminSport, mergeActivities, mergeHealth, normalizeWorkerUrl, parseHealth, syncRange, weekAverage } from './garmin'
import { manualCardio, startCardio } from './cardio'

// Erfundene Werte im Format der Garmin Personal API
const RAW = {
  tage: [
    { calendarDate: '2026-01-10', movement: { steps: { value: 8000 } }, calories: { burnedActive: 300 }, heartRate: { restingValue: 55 }, stress: { avgLevel: 25 }, bodyBattery: { minValue: 20, maxValue: 88, latestValue: 40 } },
  ],
  schlaf: { liste: [{ calendarDate: '2026-01-10', sleepTimeSeconds: 27000, deepSleepSeconds: 5400, remSleepSeconds: 5400, lightSleepSeconds: 16200, awakeSleepSeconds: 600, sleepScores: { overall: { value: 81 } } }] },
  hrv: [{ calendarDate: '2026-01-10', lastNightAvg: 50, weeklyAvg: null, baseline: null }, { calendarDate: '2026-01-09', lastNightAvg: null }],
}
const START = Date.UTC(2026, 0, 10, 8)
const run = (over = {}) => ({ activityId: 1, activityType: { typeKey: 'running' }, startTimeGMT: '2026-01-10 08:00:00', duration: 1800.4, distance: 5012.3, averageHR: 150, ...over })

describe('Garmin', () => {
  it('liest Erholungswerte, auch verpackt, und lässt leere Tage weg', () => {
    expect(parseHealth(RAW)).toEqual([
      { date: '2026-01-10', sleepMin: 450, deepMin: 90, remMin: 90, lightMin: 270, awakeMin: 10, sleepScore: 81, hrv: 50, restingHr: 55, batteryMax: 88, batteryMin: 20, batteryNow: 40, stress: 25, steps: 8000, activeKcal: 300 },
    ])
    expect(parseHealth({ tage: null, schlaf: [], hrv: undefined })).toEqual([])
  })

  it('liest VO2max für Laufen und Rad', () => {
    const vo2max = [
      { userId: 1, generic: { calendarDate: '2026-01-10', vo2MaxPreciseValue: 52.64, vo2MaxValue: 53 }, cycling: null },
      { userId: 1, generic: { calendarDate: '2025-06-01', vo2MaxPreciseValue: null, vo2MaxValue: 50 }, cycling: { calendarDate: '2025-06-01', vo2MaxPreciseValue: 47 } },
      { userId: 1, generic: { calendarDate: '2025-06-02', vo2MaxValue: 0 } },
    ]
    expect(parseHealth({ vo2max })).toEqual([
      { date: '2025-06-01', vo2Run: 50, vo2Bike: 47 },
      { date: '2026-01-10', vo2Run: 52.6 },
    ])
  })

  it('überschreibt beim Abgleich nur gelieferte Werte', () => {
    expect(mergeHealth([{ date: '2026-01-10', hrv: 50, steps: 10 }], [{ date: '2026-01-10', steps: 20 }, { date: '2026-01-09', steps: 5 }])).toEqual([
      { date: '2026-01-09', steps: 5 },
      { date: '2026-01-10', hrv: 50, steps: 20 },
    ])
  })

  it('erkennt Sportarten', () => {
    expect(['trail_running', 'indoor_cycling', 'lap_swimming', 'walking', 'motorcycling'].map(garminSport)).toEqual(['laufen', 'rad', 'schwimmen', null, null])
  })

  it('legt Einheiten an und importiert sie nicht doppelt', () => {
    const r = mergeActivities([], [run(), run({ activityId: 2, activityType: { typeKey: 'walking' } })], [])
    expect(r).toMatchObject({ added: 1, completed: 0, unsupported: 1 })
    expect(r.changed[0]).toMatchObject({ garminId: '1', startedAt: START, endedAt: START + 1_800_000, cardio: { sport: 'laufen', distanceM: 5012, avgHr: 150 } })
    expect(mergeActivities(r.changed, [run()], []).changed).toEqual([])
    expect(mergeActivities([], [run()], ['1']).changed).toEqual([])
  })

  it('ergänzt eine selbst eingetragene Einheit, ohne eigene Werte zu ändern', () => {
    const own = manualCardio({ sport: 'laufen', durationSec: 1750, distanceM: 5000, rpe: 6 }, START + 60_000)
    const r = mergeActivities([own], [run()], [])
    expect(r).toMatchObject({ added: 0, completed: 1 })
    expect(r.changed[0]).toMatchObject({ id: own.id, garminId: '1', cardio: { distanceM: 5000, avgHr: 150, rpe: 6 } })
    expect(mergeActivities([{ ...own, cardio: { sport: 'rad' } }], [run()], []).added).toBe(1)
  })

  it('wartet, solange die Einheit in der App noch läuft', () => {
    expect(mergeActivities([startCardio('laufen', START)], [run()], []).changed).toEqual([])
  })

  it('wählt den Zeitraum', () => {
    const now = new Date(2026, 0, 30, 12).getTime()
    expect(syncRange(undefined, now)).toEqual({ from: '2026-01-03', to: '2026-01-30' })
    expect(syncRange(now - 3_600_000, now).from).toBe('2026-01-26')
    expect(syncRange(now - 90 * 86_400_000, now).from).toBe('2026-01-03')
  })

  it('bildet den Schnitt erst ab 3 Tagen und ohne den Tag selbst', () => {
    const d = (n: number, hrv: number) => ({ date: `2026-01-0${n}`, hrv })
    expect(weekAverage([d(1, 40), d(2, 50), d(3, 99)], '2026-01-03', 'hrv')).toBeNull()
    expect(weekAverage([d(1, 40), d(2, 50), d(3, 60), d(4, 99)], '2026-01-04', 'hrv')).toBe(50)
  })

  it('prüft die Worker-Adresse', () => {
    expect(normalizeWorkerUrl(' garmin.x.workers.dev/ ')).toBe('https://garmin.x.workers.dev')
    expect(() => normalizeWorkerUrl('http://garmin.x.workers.dev')).toThrow('https')
  })

  describe('Abruf', () => {
    afterEach(() => vi.unstubAllGlobals())
    it('übersetzt Fehler', async () => {
      vi.stubGlobal('fetch', async () => Response.json({ fehler: 'garmin_key' }, { status: 502 }))
      await expect(fetchGarmin({ url: 'https://x', code: 'c' })).rejects.toThrow('abgelaufen')
      vi.stubGlobal('fetch', async () => new Response('<html>'))
      await expect(fetchGarmin({ url: 'https://x', code: 'c' })).rejects.toThrow('nicht der Garmin-Worker')
    })
  })
})
