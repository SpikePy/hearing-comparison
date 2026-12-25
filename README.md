# Hörvergleich — Mehrpersonen-Hörtest & Boxplot-Analyse

Eine lokale, rein clientseitige Webanwendung (ohne externe Abhängigkeiten oder Build-Schritt), mit der sich das Gehör mehrerer Personen über das menschliche Hörspektrum messen, statistisch auswerten und visuell miteinander vergleichen lässt.

## Features

- **Mehrpersonen-Vergleich (einstellbar):** Beliebig 1 bis 10 Personen mit individuellen Namen und Farbcodierung anlegen und vergleichen.
- **Interaktives Frequenzband:** Anzahl der Frequenzen (2–20) sowie Frequenzbereich (20 Hz bis 20.000 Hz) einstellen — Punkte werden standardmäßig gleichmäßig logarithmisch verteilt und lassen sich per Maus direkt auf der Frequenzkurve verschieben, per Klick hinzufügen oder per Doppelklick entfernen.
- **Mehrfachmessungen pro Frequenz:** Standardmäßig **5 Messungen pro Frequenz** (einstellbar von 1 bis 15), wahlweise zufällig gemischt oder aufsteigend.
- **Ohrmodus (Beide Ohren oder je Ohr getrennt):** Wahlweise **beide Ohren gleichzeitig (Stereo)** oder **linkes und rechtes Ohr getrennt** messen (per Web Audio `StereoPannerNode` inkl. Links/Rechts-Kopfhörertest).
- **Orientierungs-Vorschauton & Lautstärke-Rampe (Web Audio API):** Vor der ersten Messung je Frequenz wird der zu suchende Ton kurz (1 s) in voller Lautstärke angespielt (abschaltbar), damit man genau weiß, auf welche Tonhöhe man achten muss. Danach startet der Sinuston sehr leise (-85 dBFS) mit weicher Anti-Klick-Hüllkurve und wird kontinuierlich lauter (4, 6 oder 9 dB/s). Sobald der Ton hörbar ist, wird geklickt oder die **Leertaste** gedrückt.
- **Fehl-Klick-Schutz, Skip & Kalibrierung:** Ein zufälliger Vorlauf vor jedem Ton verhindert rhythmisches Klicken; nicht hörbare Frequenzen lassen sich jederzeit per Button oder Taste **`S`** überspringen; ein 1000-Hz-Testton hilft bei der einmaligen Lautstärkekalibrierung.
- **Boxplot-Diagramme & Frequenzverlauf:**
  - **Pro Person:** Boxplot je Frequenz (Minimum/Maximum-Whisker, Q1–Q3-Box, Median, Einzelmessungen & Ausreißer) sowie **verbundene Mittelwerte** als klar erkennbarer Frequenzverlauf — im getrennten Ohrmodus als gepaarte **Links (Blau, durchgezogen)** & **Rechts (Rot, gestrichelt)** Boxplots mit Filteroption.
  - **Direkter Vergleich:** Überlagerte Mittelwert-Frequenzverläufe aller Personen inkl. optionalem Q1–Q3-Streuungsband und Ohr-Filter (Links & Rechts / Nur Links / Nur Rechts).
  - Umschaltbare Y-Achse (Standard vs. Audiogramm-Stil mit leisen Werten oben) sowie interaktive Tooltips.
- **Speichern, Voreinstellungen & Exportieren:** Automatisches lokales Speichern aller Messdaten, Messparameter und Diagramm-Ansichtseinstellungen im Browser (`localStorage`), eigene **benannte Voreinstellungen (Presets)** speichern/laden/löschen, Export/Import als **JSON**, Tabellen-Export als **CSV**, Diagramm-Export als **SVG** sowie eingebaute **Demo-Daten**.

## Nutzung

### Online (GitHub Pages)
Die Anwendung ist direkt im Browser über GitHub Pages verfügbar:
**[https://spikepy.github.io/hearing-comparison/](https://spikepy.github.io/hearing-comparison/)**

### Lokal ausführen
Da die Anwendung komplett ohne Build-Tools und externe Bibliotheken auskommt, genügt einer der folgenden Wege:

1. **Direkt öffnen:** `index.html` per Doppelklick im Browser öffnen.
2. **Lokaler Webserver (optional):**
   ```bash
   python3 -m http.server 8080
   ```
   Anschließend im Browser `http://localhost:8080` aufrufen.

## Ablauf einer Messung

1. **Konfiguration:** Anzahl Personen, Namen, Frequenzanzahl, Frequenzbereich und Messungen pro Frequenz festlegen.
2. **Kalibrierung:** Kopfhörer aufsetzen, ruhige Umgebung sicherstellen, den 1000-Hz-Testton abspielen und die **Systemlautstärke einmalig fest einstellen** (zwischen den Personen nicht mehr verändern!).
3. **Messung:** Pro Person startet jeder Ton sehr leise und wird lauter. Sobald der Ton hörbar ist, den Button **„Ich höre den Ton!“** klicken oder die **Leertaste** drücken.
4. **Auswertung:** Nach der Messung werden die Mittelwerte, Vergleichskurven, Einzel-Boxplots mit verbundenen Mittelwerten sowie die vollständige Datentabelle angezeigt.

## Projektstruktur

- `index.html` — Struktur der Webanwendung (Konfiguration, Messung, Auswertung)
- `styles.css` — Modernes, dunkles UI-Design und responsive Layouts
- `audio.js` — Web-Audio-API-Tongenerator mit dB-linearer Lautstärkerampe und Anti-Klick-Fades
- `charts.js` — Statistik-Berechnung (Mittelwert, Median, Quartile, Whisker, Ausreißer) & SVG-Renderer für Boxplots und Vergleichsdiagramme
- `app.js` — Anwendungslogik, Messablauf, LocalStorage-Persistenz, Demo-Daten und JSON/CSV-Export

## Hinweis

Die Messwerte werden in **dBFS** (relativer digitaler Pegel) erfasst. Da Kopfhörer und Systemlautstärke nicht audiometrisch kalibriert sind, eignen sich die Ergebnisse ideal für den **relativen Vergleich zwischen Personen am selben Setup** — sie ersetzen jedoch keinen medizinischen Hörtest beim HNO-Arzt oder Hörakustiker.
