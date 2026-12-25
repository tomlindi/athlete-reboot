import { useState, type FormEvent } from 'react'
import { GarminError, normalizeWorkerUrl } from '../../core/garmin'
import { useStore, type GarminSyncResult } from '../store'

/** Zufälliger Zugangscode, 32 Zeichen */
function newCode(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('')
}

function resultText(r: GarminSyncResult): string {
  const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`
  return [
    'Verbunden und abgeglichen.',
    r.added ? `${n(r.added, 'neue Einheit', 'neue Einheiten')} im Verlauf.` : '',
    r.completed ? `${n(r.completed, 'eigene Einheit', 'eigene Einheiten')} mit Garmin-Werten ergänzt.` : '',
    r.unsupported ? `${n(r.unsupported, 'Aktivität', 'Aktivitäten')} anderer Sportarten übersprungen.` : '',
    r.problems ? 'Einzelne Werte konnte Garmin gerade nicht liefern.' : '',
  ]
    .filter(Boolean)
    .join(' ')
}

/** Verbindung zum eigenen Garmin-Worker (Anleitung: docs/garmin.md). */
export function GarminPage() {
  const { data, syncGarmin, disconnectGarmin } = useStore()
  const [url, setUrl] = useState(data.garmin?.url ?? '')
  const [code, setCode] = useState(data.garmin?.code ?? '')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)

  async function createCode() {
    const c = newCode()
    setCode(c)
    try {
      await navigator.clipboard.writeText(c)
      setMessage({ kind: 'ok', text: 'Code kopiert. Trage ihn bei Cloudflare als APP_CODE ein.' })
    } catch {
      setMessage({ kind: 'error', text: 'Kopieren hat nicht geklappt. Markiere den Code im Feld und kopiere ihn selbst.' })
    }
  }

  async function connect(e: FormEvent) {
    e.preventDefault()
    setMessage(null)
    setBusy(true)
    try {
      const cleanUrl = normalizeWorkerUrl(url)
      const same = data.garmin?.url === cleanUrl
      const r = await syncGarmin({ url: cleanUrl, code: code.trim(), ...(same ? { lastSync: data.garmin?.lastSync } : {}) })
      setUrl(cleanUrl)
      setMessage({ kind: 'ok', text: resultText(r) })
    } catch (err) {
      setMessage({ kind: 'error', text: err instanceof GarminError ? err.message : 'Verbinden hat nicht geklappt.' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <p className="hint">Die App holt deine Garmin-Daten über deinen eigenen kleinen Server bei Cloudflare. Dein Garmin-Key liegt nur dort, nie in der App.</p>
      <form className="inline-form" onSubmit={connect}>
        <label className="field">
          <span>Adresse des Workers</span>
          <input id="garmin-url" type="text" inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="https://garmin.name.workers.dev" value={url} onChange={(e) => setUrl(e.target.value)} />
        </label>
        <label className="field">
          <span>Zugangscode</span>
          <input id="garmin-code" type="text" autoCapitalize="none" autoComplete="off" autoCorrect="off" spellCheck={false} value={code} onChange={(e) => setCode(e.target.value)} />
        </label>
        {!data.garmin && (
          <button type="button" className="button secondary" onClick={createCode}>
            Neuen Code erzeugen und kopieren
          </button>
        )}
        <button className="button primary" disabled={busy || !url.trim() || !code.trim()}>
          {busy ? 'Garmin wird abgefragt …' : data.garmin ? 'Speichern und abgleichen' : 'Verbinden'}
        </button>
      </form>
      {message && (
        <p className={message.kind === 'ok' ? 'ok-text' : 'field-error'} role="status">
          {message.text}
        </p>
      )}
      <p className="hint">Adresse und Code bleiben auf diesem Gerät und stehen nicht im Backup. Deine Erholungswerte sind im Backup und im Export für Claude enthalten.</p>
      {data.garmin && (
        <button
          className="text-button danger wide"
          onClick={() => {
            disconnectGarmin()
            setUrl('')
            setCode('')
            setMessage({ kind: 'ok', text: 'Verbindung getrennt. Bisherige Daten bleiben erhalten.' })
          }}
        >
          Verbindung trennen
        </button>
      )}
    </>
  )
}
