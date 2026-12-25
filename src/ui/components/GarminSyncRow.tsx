import { useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { dateKey } from '../../core/dates'
import { GarminError } from '../../core/garmin'
import { useStore } from '../store'

const AUTO_SYNC_MS = 30 * 60_000
const shortDate = new Intl.DateTimeFormat('de-DE', { day: 'numeric', month: 'numeric' })
const timeFmt = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' })

// Letzter automatischer Versuch, damit ein Fehler nicht bei jedem Tab-Wechsel neu auftritt
let lastAttempt = 0

/** Stand des Garmin-Abgleichs mit Knopf. Gleicht von selbst ab, wenn die Werte älter als 30 Minuten sind. */
export function GarminSyncRow() {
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

  // Beim Öffnen des Tabs und wenn die App wieder in den Vordergrund kommt
  useEffect(() => {
    const syncIfOld = () => {
      if (document.visibilityState !== 'visible') return
      if (Date.now() - Math.max(lastSync ?? 0, lastAttempt) > AUTO_SYNC_MS) void sync()
    }
    syncIfOld()
    document.addEventListener('visibilitychange', syncIfOld)
    return () => document.removeEventListener('visibilitychange', syncIfOld)
  }, [lastSync])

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
