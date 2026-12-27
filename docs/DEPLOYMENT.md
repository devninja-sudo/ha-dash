# Raspberry Pi 3 ARM64 Produktionsdeployment

## Ziel und unterstützte Plattform

- Raspberry Pi 3 mit **Raspberry Pi OS 64-bit / ARM64** (`dpkg --print-architecture` muss `arm64` melden)
- Node.js **22.24.0 ARM64**, aus dem offiziellen Node.js-Archiv mit SHA-256-Prüfung
- Chromium aus Raspberry Pi OS
- ARM32/ARMv7 wird nicht unterstützt

Das Backend enthält `better-sqlite3@13.2.0`, ein natives N-API-Modul. Die Installation baut auf dem Pi mit `python3`, `make`, `g++` und den OS-Headers, falls npm kein passendes ARM64-Prebuild erhält. Ein Node-Major- oder ABI-Wechsel erfordert einen erneuten nativen Build. Vite und weitere native Buildwerkzeuge werden nach dem Frontend-Build mit `npm prune --omit=dev` entfernt. Der Frontend-Build selbst findet bei diesem Verfahren auf dem Pi statt und kann auf dem Pi 3 CPU/RAM beanspruchen; der native Build ist auf einen Job begrenzt, um parallele Kompilierung und Speicherdruck zu reduzieren.

## Installationsskript

Das Skript wird aus einem geklonten Repository ausgeführt. Es muss als root mit einem vorhandenen Desktopbenutzer für die Kiosk-Sitzung gestartet werden:

```sh
git clone https://github.com/devninja-sudo/ha-dash.git
cd ha-dash
sudo env \
  GITHUB_REPOSITORY=devninja-sudo/ha-dash \
  GITHUB_REF=main \
  UPDATE_CHANNEL=branch \
  UPDATE_INTERVAL=1d \
  KIOSK_USER=pi \
  ./scripts/install-rpi.sh
```

Werte:

- `GITHUB_REPOSITORY`: Repository als `owner/name`; Standard `devninja-sudo/ha-dash`.
- `GITHUB_REF`: initial zu installierender Branch oder Tag; Standard `main`.
- `UPDATE_CHANNEL`: `branch` oder `release`; Standard `branch`.
- `UPDATE_INTERVAL`: systemd-Dauer, z. B. `12h`, `1d` oder `1w`.
- `KIOSK_USER`: bereits vorhandener Desktopbenutzer; standardmäßig `SUDO_USER`.
- `NODE_VERSION`: optionaler Node-Version-Pin; Standard `22.24.0`.

Das Installationsskript installiert OS-Pakete, Node.js für ARM64, baut die initiale Anwendung und richtet die Dateien unten ein. npm-Installations-/Build-Skripte laufen als separater unprivilegierter Benutzer `ha-dash-build`, der keinen Zugriff auf `/var/lib/ha-dash` erhält. Ein erneuter Installationslauf über eine bestehende `/opt/ha-dash/current`-Installation wird abgelehnt; verwende danach den Update-Service. Das Skript bewahrt bereits vorhandene Dateien in `/etc/ha-dash` und enthält keine Tokens.

Für ein privates GitHub-Repository muss vor Installation eine PAT-Datei manuell als `/etc/ha-dash/github-token` angelegt werden (root-owned, Modus `0600`). Das Skript installiert einen `GIT_ASKPASS`-Helfer; der Token wird weder als URL-Parameter noch als Git-Kommandozeilenargument verwendet. Für ein öffentliches Repository ist kein Token nötig. Die initiale `git clone`-Anmeldung benötigt dieselbe Token-Datei, deshalb diese vor dem Skript bereitstellen.

Für ein privates Repository zuerst mit dem angemeldeten Benutzer klonen und Token-Datei vorbereiten:

```sh
gh repo clone devninja-sudo/ha-dash
cd ha-dash
sudo install -d -o root -g root -m 0750 /etc/ha-dash
read -rsp 'GitHub read-only PAT: ' TOKEN; echo
printf '%s' "$TOKEN" | sudo install -o root -g root -m 0600 /dev/stdin /etc/ha-dash/github-token
unset TOKEN
```

Danach das Installationskommando aus dem geklonten Verzeichnis ausführen. Der PAT benötigt nur Leserechte für den Ziel-Repositoryinhalt.

Das Installationsskript versucht Raspberry Pi OS Desktop-Autologin (`raspi-config ... B4`) einzuschalten. Falls dies auf dem installierten Desktop nicht gelingt, Autologin für `KIOSK_USER` in `raspi-config` aktivieren. Die Desktop-Sitzung startet danach über `~/.config/autostart/ha-dash-kiosk.desktop`.

## Touchscreen-Treiber

Das Installationsskript installiert **keinen** Touchtreiber und braucht normalerweise auch keinen. Raspberry Pi OS (Desktop) bringt Kernel-Treiber und libinput bereits mit; Chromium nutzt Touch ohne weitere Einstellungen:

- **Offizielles Raspberry-Pi-Touch-Display (DSI):** wird automatisch erkannt.
- **HDMI-Display mit USB-Touch** (üblich bei 7"–15"-Displays): USB-HID-Touch funktioniert sofort; USB-Kabel zusätzlich zu HDMI anschließen.
- **Displays mit eigenem Treiber** (z. B. manche DSI-/SPI-Modelle von Waveshare): Herstellerangabe beachten, meist ein Eintrag in `/boot/firmware/config.txt` (`dtoverlay=...`) oder Treiberskript.

Prüfen, ob Touch erkannt wird: `sudo apt install evtest && sudo evtest` zeigt ein Touch-Gerät, dessen Berührungen Ereignisse erzeugen. Verschobene Berührungspunkte bei gedrehtem Bildschirm lassen sich in der Desktop-Anzeigeeinstellung bzw. per Kalibrierung des Herstellers beheben.

## Home Assistant und VictoriaMetrics eintragen

Der Installer legt `/etc/ha-dash/ha-dash.env` ohne Zugangsdaten an. Adressen und Tokens werden nach der Installation im laufenden Dashboard unter **Verbindungen** (Seitenleiste links unten) eingetragen; ein Neustart ist nicht nötig. Das HA-Token erzeugst du in Home Assistant unter Profil → Sicherheit → Langlebige Zugriffstokens.

Gespeichert werden die Werte in `/var/lib/ha-dash/connections.json` (`0600`, Besitzer `ha-dash`). Sie überstehen Updates und liegen nicht in SQLite. UI-Werte überschreiben gleichnamige Werte aus `/etc/ha-dash/ha-dash.env`. Statusmeldungen: `journalctl -u ha-dash.service -f`.

Die Alternative per Datei bleibt möglich: `HA_WEBSOCKET_URL` und `VM_URL` in `ha-dash.env` sowie das HA-Token in `/etc/ha-dash/ha-token` (`0600`), danach `sudo systemctl restart ha-dash.service`.

## Installationspfade und Dienst

| Pfad | Inhalt | Besitzer |
| --- | --- | --- |
| `/opt/ha-dash/versions/<ref>-<sha>` | Unveränderliche gebaute Programmversion | `root:ha-dash`, nicht schreibbar durch Dienst |
| `/opt/ha-dash/current` | Symlink auf die aktive Version; wird atomar umgeschaltet | root |
| `/opt/ha-dash/node` | Symlink auf den gepinnten Node-22-Laufzeitordner | root |
| `/opt/ha-dash/staging` | temporäre Klone und Build-Artefakte | nur temporär schreibbar für `ha-dash-build` |
| `/var/lib/ha-dash` | SQLite, WAL/SHM, Update-Status | `ha-dash:ha-dash` |
| `/var/backups/ha-dash` | Datenbank- und Konfigurationssicherungen | root |
| `/etc/ha-dash/ha-dash.env` | Host, Port, `DATA_DIR`, `WEB_ROOT` | root, Gruppe `ha-dash`, Modus `0640` |
| `/etc/ha-dash/update.conf` | Repository und Updatekanal | root, Modus `0600` |
| `/var/lib/ha-dash/connections.json` | Über das UI gespeicherte HA-/VictoriaMetrics-Verbindung | `ha-dash`, Modus `0600` |
| `/etc/ha-dash/github-token` | Optionaler PAT für private Repositories | root, Modus `0600` |

`DATA_DIR=/var/lib/ha-dash` liegt unabhängig vom Programmverzeichnis. Der Updater arbeitet ausschließlich in `/opt/ha-dash/{staging,versions}` und `/var/backups/ha-dash`. `npm ci` und Build-Skripte aus dem Repository laufen als `ha-dash-build`, der keinen Zugriff auf die Daten des Dienstkontos hat. Der root-Updater wechselt nur nach erfolgreichem Build auf die fertige, root-owned Version. Er aktualisiert oder löscht keine Nutzerdaten und sichert zusätzlich `connections.json`. Im Dashboard (Dialog **Updates**) lassen sich Version und Status ansehen und eine Prüfung sofort starten: Das Backend legt nur `/var/lib/ha-dash/update-request` an, die root-Unit `ha-dash-update.path` startet daraufhin den Updater (keine Rechteerweiterung). Der Dienst läuft als unprivilegierter Benutzer `ha-dash`, hat ein read-only Programmverzeichnis und darf nur in `/var/lib/ha-dash` schreiben.

`ha-dash.service` startet nach `network-online.target` und `local-fs.target`, startet nach Abstürzen mit `Restart=on-failure` neu und schreibt stdout/stderr in journald. Node liefert das Vite-Build und `/api/health` am selben Port (Standard `3001`); `/ws` wird direkt am HTTP-Server aufgerüstet. Der Vite-Devserver wird im Produktionsbetrieb nicht verwendet. `SIGTERM` löst Backend-Shutdown und SQLite-Schließen aus.

```sh
systemctl status ha-dash.service
journalctl -u ha-dash.service -f
curl http://127.0.0.1:3001/api/health
```

Das Backend lauscht standardmäßig auf `0.0.0.0:3001` und hat keine Anmeldung.
Für einen ausschließlich lokalen Kiosk `HOST=127.0.0.1` in der
Backend-Umgebungskonfiguration setzen und den Dienst neu starten; dies
beeinträchtigt ausgehende Verbindungen zu Home Assistant und VictoriaMetrics
nicht. Bei Bindung an `0.0.0.0` ist das Dashboard einschließlich Bearbeitung
im Netzwerk erreichbar: nur in einem vertrauenswürdigen Netz betreiben und den
Port nicht ins Internet freigeben.

## Chromium-Kiosk

Der Installer richtet einen Desktop-Autostart für den vorhandenen Benutzer ein. `scripts/kiosk.sh` startet `chromium` (Fallback `chromium-browser`) mit `--kiosk` auf `http://127.0.0.1:3001/`. Schließt/abstürzt Chromium, wird es nach drei Sekunden erneut gestartet. Ein `flock` verhindert doppelte Kioskprozesse pro Benutzer. Browserprofil und Lock liegen im Benutzer-Cache, nicht in der App-Version oder SQLite-Datenbank. Das Profil `ha-dash/profile-v2` ist vom alten Kioskprofil und vom normalen Browser getrennt; das alte Profil bleibt erhalten. Touchbedienung wird nicht deaktiviert.

Der Launcher verwendet keine Root-Ausführung und startet keine zusätzlichen Browserdienste. Die Sitzung muss automatisch am Desktop angemeldet sein; ein headless systemd-Browserdienst wird absichtlich nicht eingerichtet, da Chromium eine grafische Sitzung benötigt.

### Abgeschnittenes Bild am Fernseher

Sind bereits auf dem Desktop die Ränder oder Symbole abgeschnitten, zuerst am Fernseher für den verwendeten HDMI-Eingang Overscan ausschalten (bei Panasonic häufig „16:9 Overscan“) oder ein Bildformat wie „Just Scan“, „1:1“ oder „Original“ wählen. Menübezeichnungen unterscheiden sich je nach Modell. Die Bildschirmeinstellung des Pi und die Schriftgröße müssen dafür nicht verändert werden.

Bleibt der Kiosk fehlerhaft, lässt sich sein Autostart vorübergehend deaktivieren und der Pi neu starten:

```sh
mv ~/.config/autostart/ha-dash-kiosk.desktop ~/.config/autostart/ha-dash-kiosk.desktop.disabled
sudo reboot
```

Das Dashboard bleibt über seine IP-Adresse erreichbar. Zum Testen auf dem Pi Chromium einmalig mit einem separaten Profil starten; `Alt+F4` schließt den Test:

```sh
chromium --user-data-dir="$HOME/.cache/ha-dash-kiosk-test" --no-first-run --kiosk http://127.0.0.1:3001/
```

Funktioniert die Darstellung, den Autostart wieder aktivieren und den Pi neu starten:

```sh
mv ~/.config/autostart/ha-dash-kiosk.desktop.disabled ~/.config/autostart/ha-dash-kiosk.desktop
sudo reboot
```

Ein Softwareupdate aktiviert einen deaktivierten Desktop-Autostart nicht und startet einen bereits laufenden Kiosk nicht neu. Die neue Kioskversion wird beim nächsten Start der Desktop-Sitzung verwendet.

## Updateverfahren

Der Timer startet nach dem Boot mit Verzögerung und prüft dann periodisch. Standardintervall ist ein Tag; `UPDATE_INTERVAL` beim Installieren setzt `OnUnitActiveSec`. Für eine spätere Änderung einen systemd-Drop-in anlegen:

```sh
sudo systemctl edit ha-dash-update.timer
```

```ini
[Timer]
OnUnitActiveSec=
OnUnitActiveSec=12h
```

Dann `sudo systemctl daemon-reload && sudo systemctl restart ha-dash-update.timer`.

Konfiguration in `/etc/ha-dash/update.conf`:

```ini
GITHUB_REPOSITORY=devninja-sudo/ha-dash
UPDATE_CHANNEL=release
UPDATE_BRANCH=main
```

- `release`: GitHub `releases/latest`, keine Drafts oder Pre-Releases.
- `branch`: ausschließlich `UPDATE_BRANCH`, kein beliebiger PR- oder Pull-Request-Ref.
- Vor Installation und Updates werden Git-Ref und Repositoryformat validiert.
- Optionales PAT liegt ausschließlich in `/etc/ha-dash/github-token`.

Updateablauf:

1. Repository-Ref und Commit ermitteln; falls bereits installiert, Status `up-to-date` schreiben.
2. Separat in `/opt/ha-dash/staging` klonen; `npm ci`, Produktionsbuild und `npm prune --omit=dev` ausführen.
3. Kandidatenversion nach `/opt/ha-dash/versions` verschieben. Ein bestehender Versionsordner wird nicht überschrieben.
4. Dashboarddienst stoppen, SQLite über `sqlite3 .backup` sichern und `/etc/ha-dash` kopieren. SQLite-Sicherung wird mit `PRAGMA quick_check` geprüft.
5. Symlink `/opt/ha-dash/current` atomar auf die neue Version umschalten und Service starten.
6. `/api/health` bis zu 30 Sekunden prüfen.
7. Bei Fehler: Service stoppen, alten Symlink wiederherstellen, Datenbankbackup zurückspielen und vorherige Version erneut starten. Rollback-Fehler werden separat protokolliert.

Update- und Rollbackmeldungen:

```sh
systemctl status ha-dash-update.service
journalctl -u ha-dash-update.service
cat /var/lib/ha-dash/update-status.json
ls -lt /var/backups/ha-dash
```

`ha-dash-update.service` läuft als root, da es Systemprogrammversionen und `/etc`-Sicherungen verwaltet. Der Dashboarddienst selbst bleibt unprivilegiert. GitHub wird nur für die Softwareprüfung bzw. den Updateabruf benötigt; ein bereits gestartetes Dashboard hängt nicht vom Internet ab.

### Manuelles Update / Rollback

Manuelle Prüfung:

```sh
sudo systemctl start ha-dash-update.service
sudo journalctl -u ha-dash-update.service -n 100 --no-pager
```

Ein automatischer Rollback wird bei nicht gesundem Start bereits ausgeführt. Für eine manuelle Rückkehr zur vorherigen Version während der Dienst gestoppt ist:

```sh
sudo systemctl stop ha-dash.service
sudo ln -sfn /opt/ha-dash/versions/<vorherige-version> /opt/ha-dash/current.rollback
sudo mv -Tf /opt/ha-dash/current.rollback /opt/ha-dash/current
sudo systemctl start ha-dash.service
```

Wenn das Schema der Datenbank durch das neue Programm verändert wurde, muss beim Rollback auch die passende Sicherung aus `/var/backups/ha-dash/<Zeitstempel>/ha-dash.sqlite` zurückgespielt werden. Der automatische Update-Rollback erledigt dies bereits. Bei manueller Wiederherstellung vorher Dienst stoppen, `ha-dash.sqlite-wal` und `ha-dash.sqlite-shm` nur bei gestopptem Dienst entfernen, Backup zurückkopieren, `chown ha-dash:ha-dash` und `chmod 0600` setzen und danach starten. Sicherungen liegen root-only und enthalten sensible Dashboard-/Konfigurationsdaten.

## Datenbankbackup und Wiederherstellung

Während normalem Betrieb die SQLite-Online-Backupfunktion statt einfachem Kopieren der DB-Datei verwenden:

```sh
sudo install -d -m 0700 /var/backups/ha-dash/manual
sudo sqlite3 /var/lib/ha-dash/ha-dash.sqlite \
  '.backup /var/backups/ha-dash/manual/ha-dash.sqlite'
sudo sqlite3 /var/backups/ha-dash/manual/ha-dash.sqlite 'PRAGMA quick_check;'
```

Wiederherstellung ist nur bei gestopptem Dienst durchzuführen:

```sh
sudo systemctl stop ha-dash.service
sudo cp /var/backups/ha-dash/manual/ha-dash.sqlite /var/lib/ha-dash/ha-dash.sqlite
sudo rm -f /var/lib/ha-dash/ha-dash.sqlite-wal /var/lib/ha-dash/ha-dash.sqlite-shm
sudo chown ha-dash:ha-dash /var/lib/ha-dash/ha-dash.sqlite
sudo chmod 0600 /var/lib/ha-dash/ha-dash.sqlite
sudo systemctl start ha-dash.service
```

Niemals den gesamten Datenpfad im Updateprozess entfernen oder ersetzen. Konfigurationsbackups sind separat im Update-Backupverzeichnis vorhanden.

## Bekannte Einschränkungen

- ARM64-Deployment wurde im Entwicklungscontainer nicht auf Raspberry Pi 3-Hardware ausgeführt; ein realer Pi-3-Smoke-/Lasttest bleibt erforderlich.
- Ein vollständiger Frontend-Produktionsserver und WebSocket-Serving im Backend sind implementiert; Authentifizierung/TLS sind es nicht.
- Update baut native Abhängigkeiten auf dem Zielgerät, was auf dem Pi 3 Ressourcen verbraucht. Node- und Paketversionen sind gepinnt; ein späterer Node-Major-Upgrade benötigt einen erneuten Installations-/Native-Build-Test.
- Das Installationsskript setzt Raspberry Pi OS Desktop, `raspi-config`, `chromium`, systemd und eine vorhandene grafische Benutzeranmeldung voraus.
- Home Assistant, VictoriaMetrics und die Read-only-Widgets sind Bestandteil der Anwendung. Schaltbefehle sind auf eine feste Allowlist beschränkt (siehe HOME_ASSISTANT.md).
