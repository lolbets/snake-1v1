# Snake 1v1

Snake im Browser, für 1 Spieler, 2 Spieler an einer Tastatur oder online gegeneinander (Best-of-5). Es braucht keinen Build-Schritt.

## Starten

`index.html` direkt im Browser öffnen, oder mit einem lokalen Server:

```
python -m http.server 8123
```

Danach http://127.0.0.1:8123 öffnen und im Menü **2** (oder den Button „2 Spieler“) drücken.

## Steuerung

| | Spieler 1 | Spieler 2 |
|---|---|---|
| Bewegen | W / A / S / D | Pfeiltasten |

`P` = Pause · `Esc` = Menü · `Leertaste` = neues Match nach Spielende · `F` = Vollbild (nicht während einer laufenden Runde, weil F direkt neben D liegt) · `M` = Ton an/aus.
Im Einzelspieler-Modus steuern WASD und die Pfeiltasten dieselbe Schlange.

## Online 1v1

Menü → **4** „Online 1v1“. Einer klickt **Raum erstellen** und bekommt einen 4-stelligen Code, der andere tippt den Code ein und klickt **Beitreten**. Online spielst du mit dem Namen und Skin von Spieler 1; beide steuern mit WASD oder den Pfeiltasten. Haben beide denselben Skin, bekommt der Gast einen anderen.

- Die Verbindung läuft über [PeerJS](https://peerjs.com) (WebRTC, direkt zwischen den Browsern). Zum Finden des Mitspielers nutzt PeerJS seinen kostenlosen öffentlichen Server. Ohne Internet gibt es keinen Online-Modus, alles andere geht weiter.
- Der Host (Raum-Ersteller) ist links und rechnet das Spiel. Der Gast schickt nur seine Richtungen und bekommt nach jedem Tick den Spielstand. Der Host hat deshalb einen kleinen Ping-Vorteil.
- Der Host-Tab muss sichtbar bleiben: Browser bremsen Hintergrund-Tabs aus, dann läuft das Spiel für beide langsamer.
- `P` pausiert für beide, `Esc` (in der Pause oder nach dem Match) verlässt das Spiel, `Leertaste` nach dem Match startet eine Revanche.
- Online-Matches zählen nicht in die lokale 1v1-Statistik und schalten keine Skins frei.
- Netzwerkcode: `js/net.js` (Verbindung, Raum-Code, Ping/Timeout), Spielseite im Abschnitt „Online“ in `js/game.js`.

## Fresser-Fähigkeit (1v1)

Wer 3 Futter in Folge frisst, ohne dass der Gegner dazwischen eines bekommt, wird zum **Fresser** (goldener Schein, „⚡ Fresser“ im HUD). Dann darfst du direkt in die andere Schlange hineinfahren (auch Kopf an Kopf), frisst sie und gewinnst die Runde. Wände und der eigene Körper bleiben tödlich. Die Fähigkeit bleibt, bis der Gegner wieder ein Futter frisst. Den Fortschritt zeigt das HUD als „🔥 1/3“, „🔥 2/3“. Die Anzahl steht in `CONFIG.versus.devourStreak`.

## Skins

Im Menü wählt jeder Spieler seinen Skin mit ◀ ▶ auf seiner Karte (Maus oder Pfeiltasten + Enter). Beide Spieler können nicht denselben Skin haben.
Frei: Minze, Ozean, Lava, Violett, Koralle. Freischaltbar: Tiger (Schlange mit Länge 20 im 1v1), Nacht (10 Matches im 1v1), Gold (30 Punkte im Einzelspieler), Regenbogen (Siegesserie von 3).
Freigeschaltete Skins bleiben es, auch nach einem Zurücksetzen von Bestenliste oder Statistik. Neue Skins definierst du in `CONFIG.skins` (`js/config.js`). Das Muster eines Skins ist am Spielfeld verankert: Ein Feld behält seine Farbe, solange eine Schlange darüberläuft, damit nichts flackert. Kontrast gehört deshalb in die kleinen Akzente (`accent`: Punkt, Raute, Querstreifen, Glanzpunkt), nicht in stark unterschiedliche Körperfarben.

Der Skin **Klapperschlange** (Schlitzpupillen, Kopfzeichnung, züngelnde Zunge und eine zitternde Rassel als Schwanzspitze) ist ein Namens-Skin: Er lässt sich nur wählen, wenn der Spielername auf der Karte „Luki“ lautet (`owner` in der Konfiguration). Wer sich umbenennt, verliert ihn wieder.

## Sounds

Alle Soundeffekte werden in `js/sound.js` per Web Audio API erzeugt, es gibt keine Audiodateien. Es gibt Sounds für Countdown, Start, Fressen (pro Spieler etwas anders, höher mit wachsender Länge), Crash, Rundensieg, Unentschieden, Matchsieg, Game Over, neuen Rekord, freigeschalteten Skin, Pause und Menü-Navigation.
`M` oder der Button „Ton“ im Menü schaltet stumm. Die Einstellung steht in `localStorage` unter `snake_sound`.

## Bestenliste & Statistik

Menü → **3** „Bestenliste & Statistik“. Dort lassen sich die Top 10 und die 1v1-Statistik getrennt zurücksetzen (mit Sicherheitsabfrage).
Spielernamen für 1v1: im Menü auf „Spieler 1“ / „Spieler 2“ klicken und tippen.

Gespeichert wird in `localStorage` (JSON mit `version`):

- `snake_highscores`: `{ version, lastName, entries: [{ name, score, date: "TT.MM.JJJJ", ts }] }`
- `snake_1v1_stats`: `{ version, names: [n1, n2], players: [{ matchesWon, roundsWon, currentStreak, bestStreak, longestSnake }, …], draws }`
- `snake_skins`: `{ version, selected: [skinP1, skinP2], unlocked: [ids] }`

Zum Testen alles löschen (Browser-Konsole, F12):

```js
localStorage.removeItem('snake_highscores'); localStorage.removeItem('snake_1v1_stats'); localStorage.removeItem('snake_skins'); location.reload();
```

## Aufbau

- `js/config.js`: Tastenbelegung, Spielfeld, Tempo, Farben und Regeln, alles an einer Stelle
- `js/storage.js`: Speicherlogik (`VersionedStore` laden/speichern/zurücksetzen, `Highscores`, `VersusStats`, `SkinStore`)
- `js/sound.js`: synthetisierte Soundeffekte (`Sound.play(name)`) und Stummschaltung
- `js/net.js`: Online-Verbindung per PeerJS (`NetSession`: Raum erstellen/beitreten, senden, Ping/Timeout)
- `js/snake.js`: Klasse `Snake` (Eingabepuffer, 180°-Sperre, Schritt planen und übernehmen), die beide Modi nutzen
- `js/game.js`: Spielablauf, gleichzeitige Kollisionsprüfung pro Tick, HUD und Rendering
- `index.html`, `css/style.css`: Seite und Layout
