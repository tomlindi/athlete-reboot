# Garmin verbinden

Garmin erlaubt keine Abfragen direkt aus dem Browser. Dazwischen steht deshalb ein kleiner
Cloudflare Worker (`worker/garmin-worker.js`). Er kennt den Garmin-Key, speichert keine Daten und
antwortet nur mit dem richtigen Zugangscode. **Key und Code gehören nie ins Repository.**

1. **App:** Einstellungen → Garmin → „Neuen Code erzeugen und kopieren“. Den Code kurz sicher
   ablegen, die App merkt ihn sich erst nach dem Verbinden.
2. **Cloudflare:** Auf dash.cloudflare.com einen neuen Worker anlegen (einfache Vorlage), Namen
   wählen und veröffentlichen.
3. Den Code des Workers bearbeiten, alles durch den Inhalt von `worker/garmin-worker.js` ersetzen
   und wieder veröffentlichen.
4. In den Einstellungen des Workers unter den Variablen zwei Einträge vom Typ **Secret** anlegen:
   - `GARMIN_KEY`: der Key von https://connect.garmin.com/app/settings/personalApiToken
   - `APP_CODE`: der Code aus Schritt 1
5. **App:** Adresse des Workers (`https://….workers.dev`) und Code eintragen, „Verbinden“.

Läuft der Garmin-Key ab, reicht es, `GARMIN_KEY` bei Cloudflare zu ersetzen.
Nach einem App-Update mit neuem Worker (zuletzt 0.16.0 für VO2max) Schritt 3 wiederholen. Key und Code bleiben.
Gelesen werden Tageswerte, Schlaf, HRV, VO2max (ein Jahr) und die letzten 50 Aktivitäten. Laufen, Rad und Schwimmen
landen im Verlauf, andere Sportarten werden übersprungen.
