# HQ Lab · Asset 3D (Blender)

Tutto è generato da script Python `bpy` (Blender 5.2 LTS), senza servizi a pagamento.

## Ricostruire tutto
```
"C:/Program Files/Blender Foundation/Blender 5.2/blender.exe" -b -P assets/3d/scripts/build_all.py
```
Ogni fase gira in un processo Blender separato (circa 25 s in totale). Per un solo personaggio: `... -P assets/3d/scripts/build_all.py -- kai`.
Fasi singole (tutte con `-b --factory-startup -P script.py -- <id>`): `build_character`, `build_animations`, `export_glb`, `render_sheet`, `render_avatar`, `build_cave`, `render_cave`, `export_cave`.

## Struttura
```
assets/3d/
├── blender/       # .blend sorgente (kai.blend, cave.blend) + cave_lights.json
├── scripts/       # build_*.py, render_*.py, export_*.py, animations.py, styles.py, props.py
│   └── shared/    # toon.py (materiali), outline.py (inverted hull), geo.py, rig.py (armatura comune + pesi),
│                  # face.py (volto/espressioni), envgeo.py (ambiente), compose.py (impaginazione 2D), screens.py
├── shared/        # palette.json, stations.json (19 agenti + 5 postazioni libere, colori)
├── characters/    # kai.json (un file per agente)
└── out/           # kai/ (kai.glb, model_sheet, avatar_1024, card, animazioni, report.json) e cave/ (cave.glb, render, report.json)
```

## Aggiungere un agente
1. Copia `characters/kai.json` in `characters/<id>.json` e cambia nome, colore, `skin`, `eyes`, `hair`, `outfit`, `prop`.
2. `build_all.py` costruisce da solo rig, shape key, 6 clip, GLB, model sheet, avatar, card e striscia animazioni.

Oggi la libreria di stili contiene: capelli `short_wavy_ahoge`, felpa oversize con grembiule e cargo, oggetto `storyboard_tablet`.
Un look nuovo (altri capelli, un altro oggetto di ruolo) si aggiunge come funzione in `styles.py` / `props.py` e si seleziona dal JSON.
La base (corpo chibi 2,5 teste, armatura da 28 ossa, volto con shape key, pesi, contorni) è unica e non cambia.
Le animazioni sono scritte sulle ossa della base: valgono per ogni agente; per l'oggetto di ruolo (tablet/stilo) c'è la logica in `animations.py` (`place_tablet`, `bake_stylus`).

## Contratto con l'app (React Three Fiber)
**kai.glb** (Draco: servono i decoder, `useGLTF` di drei li carica da solo)
- Scala in metri, Y su, origine ai piedi, il personaggio guarda +Z. Altezza a riposo 1,16 m.
- Clip: `idle`, `working`, `talking`, `waiting` (loop, usare `LoopRepeat`); `celebrate`, `error` (una volta, `LoopOnce` + `clampWhenFinished`). 30 fps. Le clip definiscono tutti gli osso e tutti i morph target, quindi il crossfade non lascia espressioni "appese".
- Morph target sulla mesh `kai_face`: `happy`, `focused`, `surprised`, `worried`, `blink`, `viseme_A`, `viseme_O`, `viseme_closed` (la neutra è la base). Imposta `morphTargetInfluences` via `morphTargetDictionary`.
- Contorni: mesh unica `kai_outline` (inverted hull, una draw call), materiale `mat_outline_ink` (`extras.kind = "outline"`, `side: BackSide`/culling frontale). Nascondibile.
- Materiali: ogni materiale ha `extras.kind`: `toon` (usare `MeshToonMaterial` con `gradientMap` a 2-3 gradini; colore = base color), `unlit` (occhi, bocca, sopracciglia, riflesso capelli: `MeshBasicMaterial`), `screen` (tablet, texture inclusa), `outline`.
- Il volto (`kai_face`) è fatto di patch appoggiate alla testa a 1-8 mm: attivare `polygonOffset` sui materiali `unlit`/`skin` del volto, e non far proiettare ombre ai capelli sul volto (il render usa luci senza ombre sul personaggio).
- Ossa utili: `tablet` (figlio di `L_hand`), `stylus` (animato: dietro l'orecchio o in mano), `hair_ahoge_01/02`, `hair_side_L/R`, `hair_back` (follow-through, animate nelle clip).

**cave.glb**
- Schermi: materiali `screen_station_01`…`screen_station_24`, `screen_kpi_wall`, `screen_console` (+`_left`, `_right`), `screen_maps`, `screen_maps_wall`, `screen_archive`. UV piene 0-1 (u da sinistra a destra visti dal centro, v verso l'alto). Emissivi neutri: l'app assegna la sua `CanvasTexture`/`VideoTexture`.
- Postazioni: oggetti `station_01`…`station_24`; ancore `anchor_station_01`…`24` (empty). Il personaggio va messo come figlio dell'ancora a trasformazione identità: guarda già verso il centro. Le postazioni 20-24 sono libere (neon spento).
- Neon: materiali `neon_station_XX` (colore dell'agente da `shared/stations.json`), `cave_neon_*`.
- Orientamento: nel .blend il fondo con la parete KPI è a +Y; in glTF diventa -Z. Camera di default consigliata (R3F): posizione (0, 7.6, 15.5), target (0, 2.2, -4), fov verticale ~ 49° (equivale al render `cave_overview.png`).
- Nebbia, luci consigliate e colori sono in `out/cave/report.json`.

## Bake dell'illuminazione
Non eseguito: la Caverna usa colori toon piatti più neon emissivi e 3 luci semplici (sole di chiave, area blu sulla parete KPI, punto ciano sulla consolle), documentate in `out/cave/report.json`. Motivo: con materiali a gradini il bake in texture aggiunge peso e sfumature che rompono l'aspetto cel-shading; il costo è 20k triangoli e nessuna texture, quindi il carico è basso comunque. Se serve, il passo naturale è un bake AO nei vertex color di `cave_rock` e `cave_floor`.

## Render
Eevee (Blender 5.x: motore `BLENDER_EEVEE`), materiali Diffuse -> Shader to RGB -> Color Ramp costante, contorni con Freestyle a spessore costante in pixel (i contorni inverted-hull sono nascosti nei render). Gli schermi della Caverna nei render hanno contenuti segnaposto generati da `shared/screens.py` (non finiscono nel GLB).
