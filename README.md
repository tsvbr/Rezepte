# Rezepte

Meine Rezept-App fürs iPhone, eine Web-App, die über GitHub Pages läuft.
Auf dem iPhone in Safari öffnen, dann **Teilen → Zum Home-Bildschirm**.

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
      "erstellt": "2026-12-05",
      "geaendert": "2026-12-05"
    }
  ]
}
```

- `menge` ist immer eine Zahl für die angegebenen `portionen` (z. B. `0.5`, keine Brüche als Text).
- Übliche Einheiten: g, kg, ml, l, EL, TL, Prise, Bund, Dose, Pck., Stück, Zehen, Scheiben, Handvoll.
- Die Datei muss gültiges JSON bleiben (UTF-8, 2 Leerzeichen eingerückt).
