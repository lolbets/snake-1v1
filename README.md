# Snake 1v1

Snake im Browser, für 1 Spieler, 2 Spieler an einer Tastatur oder 2–4 Spieler online (Best-of-5). Es braucht keinen Build-Schritt.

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

Menü: `1` = 1 Spieler · `2` = 2 Spieler · `3` = Bestenliste & Statistik · `4` = Online (2–4 Spieler) · `5` = Modus umschalten (Klassisch / Ohne Wände) · `6` = Crazymodus an/aus.

`P` = Pause · `Esc` = Menü · `Leertaste` = neues Match nach Spielende · `F` = Vollbild (nicht während einer laufenden Runde, weil F direkt neben D liegt) · `M` = Ton an/aus.
Im Einzelspieler-Modus steuern WASD und die Pfeiltasten dieselbe Schlange.

## Online (2–4 Spieler)

Menü → **4** „Online (2–4 Spieler)“. Einer klickt **Raum erstellen** und bekommt einen 4-stelligen Code. Bis zu 3 andere tippen den Code ein und klicken **Beitreten**. In der Lobby sehen alle, wer schon im Raum ist. Der Host klickt **Spiel starten**, sobald mindestens 2 Spieler da sind. Danach kann niemand mehr beitreten.

Online spielst du mit dem Namen und Skin von Spieler 1, alle steuern mit WASD oder den Pfeiltasten. Ist dein Skin im Raum schon vergeben, bekommst du einen anderen. Gleiche Namen bekommen eine Nummer.

- **2 Spieler**: normale Map (31 × 21), wie das lokale 1v1.
- **3 oder 4 Spieler**: große Map (61 × 41, doppelt so breit und doppelt so hoch) mit 3 Futtern gleichzeitig. Zu Rundenbeginn liegt nur ein Futter genau in der Mitte, alle Schlangen sind gleich weit davon entfernt (Windrad-Aufstellung, jede hat ihre eigene Bahn). Danach wird auf 3 aufgefüllt.
- Wer crasht, scheidet aus. Seine Schlange bleibt bis zum Rundenende als Hindernis liegen. Wer als Letzter übrig ist, gewinnt die Runde, wer zuerst 3 Runden gewinnt, das Match.
- Verlässt ein Gast das Spiel (`Esc`, Tab geschlossen, Verbindung weg), scheidet seine Schlange aus und die anderen spielen weiter. Ist nur noch der Host übrig, endet das Spiel. Verlässt der Host das Spiel, endet es für alle.
- Die Verbindung läuft über [PeerJS](https://peerjs.com) (WebRTC, direkt zwischen den Browsern). Zum Finden der Mitspieler nutzt PeerJS seinen kostenlosen öffentlichen Server. Ohne Internet gibt es keinen Online-Modus, alles andere geht weiter.
- Der Host rechnet das Spiel und ist mit jedem Gast direkt verbunden (Gäste untereinander nicht). Gäste schicken nur ihre Richtungen und bekommen nach jedem Tick den Spielstand. Der Host hat deshalb einen kleinen Ping-Vorteil.
- Der Host-Tab muss sichtbar bleiben: Browser bremsen Hintergrund-Tabs aus, dann läuft das Spiel für alle langsamer.
- `P` pausiert für alle, `Esc` (in der Pause oder nach dem Match) verlässt das Spiel, `Leertaste` nach dem Match startet eine Revanche.
- Online-Matches zählen nicht in die lokale 1v1-Statistik und schalten keine Skins frei. Die gewonnenen Matches stehen im HUD, solange der Raum besteht.
- Alle müssen dieselbe Spielversion geladen haben (sonst kommt „verschiedene Spielversionen“).
- Welche Map bei wie vielen Spielern gilt, steht in `CONFIG.mapForPlayers`. Maße, Startpositionen und Futteranzahl stehen in `CONFIG.maps`.
- Netzwerkcode: `js/net.js` (Verbindungen, Raum-Code, Ping/Timeout), Lobby und Spielseite im Abschnitt „Online“ in `js/game.js`.

## Modus „Ohne Wände“

Im Menü schaltet `5` (oder der Button „Modus“) zwischen **Klassisch** und **Ohne Wände** um. Ohne Wände fährst du über den Rand und kommst auf der gegenüberliegenden Seite wieder heraus (gestrichelter Rand). Der eigene Körper und andere Schlangen bleiben tödlich. Die Einstellung gilt für alle Modi und wird gespeichert. Online gilt der Modus des Hosts. Der Einzelspieler hat ohne Wände eine eigene Top 10 (die Statistik-Seite zeigt die Liste des gewählten Modus). Gold wird nur mit Wänden freigeschaltet.

## Crazymodus

Im Menü schaltet `6` (oder der Button „Crazymodus“) den Crazymodus an oder aus. Er lässt sich mit „Ohne Wände“ kombinieren, gilt für alle Modi und wird gespeichert; online gilt die Einstellung des Hosts. Dann sind 20 % des Futters Gegenstände, der Rest ist normales Futter (Speed gibt es dort nur als Gegenstand, nicht als blaues Futter). Gegenstände zählen wie Futter (Punkt + ein Feld länger) und lösen zusätzlich ihre Fähigkeit aus:

| Gegenstand | Wirkung |
|---|---|
| ⚡ Speed | 3 Sekunden doppelt so schnell |
| 💥 Blendgranate | Alle anderen sind 3 Sekunden geblendet: erst alles weiß, dann wird es langsam wieder klar. Online sieht das nur der Geblendete; lokal wird der ganze Bildschirm weiß, nur wer die Granate gezündet hat, sieht seine Schlange weiter. |
| 💣 Bombe | Bleibt dort liegen, wo sie eingesammelt wurde, und explodiert nach 3 Sekunden (Radius 2, rot markiert). Getroffene Körperteile werden abgetrennt (alles ab dem ersten getroffenen Segment bis zum Schwanz). Liegt ein Kopf im Radius, ist die Schlange raus – auch die eigene! |
| ❄️ Eis | Alle anderen frieren 2 Sekunden ein und bewegen sich nicht. |
| 🛡️ Schild | 5 Sekunden unverwundbar: fährt durch Schlangen und den eigenen Körper, kommt an der Wand auf der anderen Seite heraus, Bomben, Eis und Blendgranaten wirken nicht, und niemand kann dich fressen. |

Im Einzelspieler gibt es nur Speed, Bombe und Schild (Blendgranate und Eis bräuchten Gegner). Der Einzelspieler hat im Crazymodus eine eigene Top 10. Anteil (`itemChance`), Dauer, Radius und Häufigkeit der Gegenstände stehen in `CONFIG.crazy`.

## Frontalzusammenstoß

Fahren zwei Schlangen Kopf an Kopf ineinander (gleiches Zielfeld oder sie tauschen die Felder), frisst die längere die kürzere. Sind beide gleich lang, scheiden beide aus (zu zweit: Unentschieden). Hat eine der beiden die Fresser-Fähigkeit, gewinnt sie unabhängig von der Länge. Mit 3–4 Spielern läuft die Runde weiter.

## Fresser-Fähigkeit (1v1)

Wer 3 Futter in Folge frisst, ohne dass der Gegner dazwischen eines bekommt, wird zum **Fresser** (goldener Schein, „⚡ Fresser“ im HUD). Dann darfst du direkt in die andere Schlange hineinfahren (auch Kopf an Kopf), frisst sie und gewinnst die Runde. Wände und der eigene Körper bleiben tödlich. Die Fähigkeit bleibt, bis der Gegner wieder ein Futter frisst. Online mit 3–4 Spielern unterbricht jedes Futter eines anderen die Serie, und ein Fresser darf jede lebende Schlange fressen (die Runde läuft weiter, bis nur noch einer übrig ist). Den Fortschritt zeigt das HUD als „🔥 1/3“, „🔥 2/3“. Die Anzahl steht in `CONFIG.versus.devourStreak`.

## Skins

Im Menü wählt jeder Spieler seinen Skin mit ◀ ▶ auf seiner Karte (Maus oder Pfeiltasten + Enter). Beide Spieler können nicht denselben Skin haben.
Frei: Minze, Ozean, Lava, Violett, Koralle. Freischaltbar: Tiger (Schlange mit Länge 20 im 1v1), Nacht (10 Matches im 1v1), Gold (30 Punkte im Einzelspieler), Regenbogen (Siegesserie von 3).
Freigeschaltete Skins bleiben es, auch nach einem Zurücksetzen von Bestenliste oder Statistik. Neue Skins definierst du in `CONFIG.skins` (`js/config.js`). Das Muster eines Skins ist am Spielfeld verankert: Ein Feld behält seine Farbe, solange eine Schlange darüberläuft, damit nichts flackert. Kontrast gehört deshalb in die kleinen Akzente (`accent`: Punkt, Raute, Querstreifen, Glanzpunkt), nicht in stark unterschiedliche Körperfarben.

Der Skin **Klapperschlange** (Schlitzpupillen, Kopfzeichnung, züngelnde Zunge und eine zitternde Rassel als Schwanzspitze) ist ein Namens-Skin: Er lässt sich nur wählen, wenn der Spielername auf der Karte „Luki“ lautet (`owner` in der Konfiguration). Wer sich umbenennt, verliert ihn wieder.

Der Skin **Purpurkobra** ist frei wählbar: violetter Körper mit gelben Bauchringen und gelber Schwanzspitze, Schlitzpupillen, züngelnde Zunge und ein gespreiztes Nackenschild (`hood`) mit Augenflecken und rotem Bogen, das sich im Atemtakt leicht weitet.

Der Skin **Ninja** ist frei wählbar: anthrazitfarbener Körper mit silbernen Wurfsternen (`shuriken`), die abwechselnd gedreht sind. Der Kopf trägt eine Maske mit hautfarbenem Augenschlitz, schmalen Augen mit grimmigen Brauen (blinzeln ab und zu) und ein rotes Stirnband, dessen zwei Bänder vom Knoten am Hinterkopf im Wind flattern. Weil der Kopf sehr dunkel ist, nutzt der Skin `ui` für eine rote Spielerfarbe in HUD und Lobby.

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
