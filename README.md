# Rezepte

Meine Rezept-App fürs iPhone, eine Web-App, die über GitHub Pages läuft.
Auf dem iPhone in Safari öffnen, dann **Teilen → Zum Home-Bildschirm**.

## Funktionen

Rezepte mit Suche und Kategorien, Portionen umrechnen, Kochmodus mit Timern, Wischen, Vorlesen und Sprachsteuerung,
Einkaufsliste (auch an iPhone-Erinnerungen per Kurzbefehl), Wochenplaner, „Was koche ich heute?“, Kühlschrank-Suche,
Ersatz-Vorschläge, Umrechnung amerikanischer Einheiten, geschätzte Nährwerte, Kochnotizen, Teilen, Hell/Dunkel.
Wochenplan, Einkaufsliste und Kühlschrank werden nur auf dem jeweiligen Gerät gespeichert.

## Aufbau

| Datei | Inhalt |
|---|---|
| `index.html`, `style.css`, `app.js` | die App |
| `sw.js`, `manifest.webmanifest`, `icons/` | Offline-Modus & Home-Bildschirm-Icon |
| `data/rezepte.json` | **alle Rezepte** |
| `images/` | Rezeptfotos (JPG, max. ca. 1400 px) |

## Datenformat (`data/rezepte.json`)

Hinweis für Claude und andere Helfer: Neue Rezepte werden ans Array `rezepte` angehängt,
bestehende werden anhand der `id` ersetzt. Alle anderen Rezepte bleiben unverändert.

```json
{
  "version": 1,
  "rezepte": [
    {
      "id": "linsencurry",               // eindeutig, klein, nur a-z 0-9 und -
      "titel": "Linsencurry",
      "portionen": 4,                    // Zahl oder null (dann keine Umrechnung)
      "zeit": "35 Min.",
      "tags": ["vegetarisch", "Curry"],
      "bild": "images/linsencurry.jpg",  // relativer Pfad oder "" ohne Foto
      "quelle": "https://www.instagram.com/reel/…",
      "zutaten": [
        { "abschnitt": "Für das Curry" },                         // optionale Zwischenüberschrift
        { "menge": 200, "einheit": "g", "name": "rote Linsen" },
        { "menge": 2, "bis": 3, "einheit": "Zehen", "name": "Knoblauch" },  // Bereich 2–3
        { "menge": 0.5, "einheit": "TL", "name": "Kurkuma" },
        { "menge": null, "einheit": "", "name": "Salz" }           // ohne Menge
      ],
      "schritte": ["Ein Schritt pro Eintrag …"],
      "notizen": "",
      "kategorie": "Hauptgericht",       // optional: Hauptgericht, Beilage, Suppe, Salat, Frühstück, Snack, Dessert, Backen, Getränk
      "emoji": "🍛",                     // optional, sonst automatisch
      "naehrwerte": { "kcal": 520, "eiweiss": 24, "kohlenhydrate": 60, "fett": 18, "geschaetzt": true },  // pro Portion
      "kochnotizen": [{ "datum": "2026-12-06", "text": "Nächstes Mal weniger Chili" }],  // schreibt die App selbst
      "erstellt": "2026-12-05",
      "geaendert": "2026-12-05"
    }
  ]
}
```

- `menge` ist immer eine Zahl für die angegebenen `portionen` (z. B. `0.5`, keine Brüche als Text).
- Übliche Einheiten: g, kg, ml, l, EL, TL, Prise, Bund, Dose, Pck., Stück, Zehen, Scheiben, Handvoll.
- Schritte möglichst als „Kurzer Titel (ca. 10 Min.): Anleitung …“ schreiben. Der Titel wird im Kochmodus zur Überschrift, Zeitangaben werden zu Timern.
- Nährwerte immer grob schätzen (pro Portion, ohne optionale Beilagen) und `"geschaetzt": true` setzen.
- Fotos: ein schönes Standbild aus dem Video als JPG nach `images/<id>.jpg` (max. ca. 1400 px), Pfad in `bild`.
- `kochnotizen` gehören dem Nutzer: beim Ändern eines Rezepts nie löschen.
- Die Datei muss gültiges JSON bleiben (UTF-8, 2 Leerzeichen eingerückt).
