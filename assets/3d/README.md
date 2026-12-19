# HQ Lab · Asset 3D (Blender)

Tutto è generato da script Python `bpy` (Blender 5.2 LTS), senza servizi a pagamento.
Versione **v2** (stile "più anime", in attesa dell'approvazione di Giovanni): solo Kai e la Caverna.

## Ricostruire tutto
```
"C:/Program Files/Blender Foundation/Blender 5.2/blender.exe" -b -P assets/3d/scripts/build_all.py
```
Ogni fase gira in un processo Blender separato (circa 40 s in totale). Per un solo personaggio: `... -P assets/3d/scripts/build_all.py -- kai`.
Fasi singole (tutte con `-b --factory-startup -P script.py -- <id>`): `build_character`, `build_animations`, `check_clips`, `export_glb`, `render_sheet`, `render_avatar`, `build_cave`, `render_cave`, `export_cave`.

## Struttura
```
assets/3d/
├── blender/       # .blend sorgente (kai.blend, cave.blend) + cave_lights.json
├── scripts/       # build_*.py, render_*.py, export_*.py, check_clips.py, animations.py, styles.py, props.py
│   └── shared/    # toon.py (materiali toon), outline.py (inverted hull), geo.py, rig.py (armatura comune + pesi),
│                  # face.py (volto/espressioni), envgeo.py (ambiente), fx.py (coni di luce/foschia additivi),
│                  # compose.py (impaginazione 2D), scene.py (Freestyle, luci), screens.py
├── shared/        # palette.json, stations.json (19 agenti + 5 postazioni libere, colori)
├── characters/    # kai.json (un file per agente)
└── out/           # kai/ (kai.glb, model_sheet, avatar_1024, card, animazioni, report.json, clip_check.json)
                   # cave/ (cave.glb, render, report.json)
```

## Stile v2 (come è fatto)
- **Toon a due toni** (`shared/toon.py`, `mode="nl"`): N·L calcolato nello shader sulle *normali di shading*, gradino netto, colore d'ombra tinto per materiale (pelle rosato-arancio, felpa blu-violaceo, capelli bruno-viola), rim light sottile nella tinta del materiale. Luce e rim stanno nel gruppo di nodi condiviso `HQ_ToonLight`, che i render orientano rispetto alla camera (stessa illuminazione "disegnata" in ogni vista). Nessuna ombra proiettata: niente sporcizia. La Caverna usa invece `mode="lights"` (Shader to RGB, illuminata dai neon).
- **Normali personalizzate**: testa e patch del volto da una sfera arretrata (`build_base.skin_normal`: il volto resta chiaro, l'ombra è una falce sul lato lontano e sotto il mento); collo sempre in ombra; capelli dal guscio ellissoidale (70%) + sezione della ciocca (30%), così il bordo d'ombra segue le ciocche senza tasselli.
- **Capelli** (`styles.hair_short_wavy_ahoge`): ciocche grandi a sezione lenticolare con punte grafiche, spazzate su un guscio; la sezione sta tutta sopra la linea guida (mai dentro la testa). Highlight "angel ring" a zig-zag in una texture 1024×512 in UV sferiche (`kai_hair_ring`): identico nel render e nel GLB.
- **Volto** (`shared/face.py`): occhi +28% di area e più alti, iride a bande (scuro / ambra / bagliore), pupilla grande, due riflessi bianchi, palpebra superiore spessa con due ciglia stilizzate, ciglia inferiori, sopracciglia sottili e alte, naso a tratto, bocca piccola, blush ovale con tratteggio, ombra stilizzata della frangia sulla fronte (zig-zag, non scende mai sugli occhi).
- **Contorni dei render**: Freestyle a due set (`shared/scene.enable_freestyle`), contorno esterno della silhouette spesso (5,6 px a 960 px di altezza, ~1,75× v1) e linee interne sottili (~40%: ciocche, pieghe nette, confini di materiale), inchiostro tinto `#261B30`.

## Aggiungere un agente
1. Copia `characters/kai.json` in `characters/<id>.json` e cambia nome, colore, `skin`, `eyes`, `hair`, `outfit`, `prop`.
2. `build_all.py` costruisce da solo rig, shape key, 6 clip, controllo clip, GLB, model sheet, avatar, card e striscia animazioni.

Oggi la libreria di stili contiene: capelli `short_wavy_ahoge`, felpa oversize con grembiule e cargo, oggetto `storyboard_tablet`.
Un look nuovo (altri capelli, un altro oggetto di ruolo) si aggiunge come funzione in `styles.py` / `props.py` e si seleziona dal JSON.
La base (corpo chibi 2,5 teste, armatura da 28 ossa, volto con shape key, pesi, contorni) è unica e non cambia.

## Controllo delle clip
`check_clips.py` campiona tutti i fotogrammi delle 6 clip, valuta le mesh deformate e cerca intersezioni (BVH) su 38 coppie di parti che non devono toccarsi (mani, maniche, stilo, tablet, testa, capelli, cappuccio, grembiule, gambe, scarpe); verifica anche che lo stilo resti nella stessa presa. Risultato in `out/<id>/clip_check.json` e nel `report.json`. v2: 0 intersezioni, deriva dello stilo 0 mm.

## Contratto con l'app (React Three Fiber)
**kai.glb** (Draco: servono i decoder, `useGLTF` di drei li carica da solo)
- Scala in metri, Y su, origine ai piedi, il personaggio guarda +Z. Altezza a riposo 1,13 m.
- Clip: `idle`, `working`, `talking`, `waiting`, **`error`** (loop, `LoopRepeat`; v2: `error` ora è un loop leggibile: sussulto, "no" con la testa, grattata della testa); `celebrate` (una volta, `LoopOnce` + `clampWhenFinished`). 30 fps. Le clip definiscono tutti gli ossi animati e tutti i morph target, quindi il crossfade non lascia espressioni "appese".
- Morph target sulla mesh `kai_face`: `happy`, `focused`, `surprised`, `worried`, `blink`, `viseme_A`, `viseme_O`, `viseme_closed` (invariati) + **v2** `look_L`, `look_R`, `look_up` (solo iride/pupilla/riflessi: per far guardare Kai verso la camera o il cursore). La neutra è la base.
- Contorni: mesh unica `kai_outline` (inverted hull, una draw call, decimata al 30% e senza i pezzi minuti), materiale `mat_outline_ink` (`extras.kind = "outline"`, `side: FrontSide` nell'app: il guscio è già invertito nel GLB (con `BackSide` copre il personaggio, verificato dal frontend)). Nascondibile.
- Materiali: ogni materiale ha `extras.kind`: `toon` (usare `MeshToonMaterial` con `gradientMap` a **2 gradini**: colore = base color, ombra = `extras.shade_hex`, soglia `extras.toon_threshold` in N·L), `unlit` (occhi, bocca, sopracciglia, blush, naso, ombra della frangia: `MeshBasicMaterial`), `screen` (tablet, texture inclusa), `outline`. `kai_hair` ha la texture `kai_hair_ring` come base color (`map`): l'angel ring è già lì. Riepilogo per materiale in `report.json` → `toon`.
- Il volto (`kai_face`) è fatto di patch appoggiate alla testa a 1-10 mm: attivare `polygonOffset` sui materiali `unlit`/`skin` del volto, e non far proiettare ombre ai capelli sul volto (l'ombra della frangia è già disegnata).
- Normali personalizzate esportate (testa, volto, capelli, collo): non ricalcolarle (`computeVertexNormals`) nell'app.
- Ossa utili: `tablet` (figlio di `L_hand`; v2: il tablet è tenuto per il bordo laterale), `stylus` (v2: **figlio fisso di `R_hand`**, non animato, stessa presa in tutte le clip), `hair_ahoge_01/02`, `hair_side_L/R`, `hair_back` (follow-through, animate nelle clip).

**cave.glb**
- Schermi: materiali `screen_station_01`…`screen_station_24`, `screen_kpi_wall`, `screen_console` (+`_left`, `_right`), `screen_maps`, `screen_maps_wall`, `screen_archive`. UV piene 0-1 (u da sinistra a destra visti dal centro, v verso l'alto). Emissivi neutri: l'app assegna la sua `CanvasTexture`/`VideoTexture`.
- Postazioni: oggetti `station_01`…`station_24`; ancore `anchor_station_01`…`24` (empty). Il personaggio va messo come figlio dell'ancora a trasformazione identità: guarda già verso il centro. Le postazioni 20-24 sono libere (neon spento).
- Neon: materiali `neon_station_XX` (colore dell'agente da `shared/stations.json`), `cave_neon_*`.
- **v2 · atmosfera nel GLB**: oggetto `cave_fx_light` con materiali `fx_*` (`extras.kind = "additive"`, `extras.intensity`): coni di luce dalla volta, fascio sulla consolle, coni colorati delle lampade di ogni postazione attiva con chiazza a terra, foschia a terra, alone davanti alla parete KPI, globo olografico della sala mappe. La dissolvenza è nel colore di vertice `COLOR_0` (alpha). In R3F: `MeshBasicMaterial({ color, vertexColors: true, transparent: true, blending: AdditiveBlending, depthWrite: false, side: DoubleSide, opacity: extras.intensity })` e `renderOrder` alto. Leggibili senza post-processing; la `fogExp2` resta consigliata.
- Orientamento: nel .blend il fondo con la parete KPI è a +Y; in glTF diventa -Z. Camera di default consigliata (R3F): posizione (0, 7.6, 15.5), target (0, 2.2, -4), fov verticale ~ 49° (equivale al render `cave_overview.png`).
- Nebbia, luci consigliate, colori e materiali FX sono in `out/cave/report.json`.

## Bake dell'illuminazione
Non eseguito: la Caverna usa colori toon piatti più neon emissivi, coni/foschia additivi (v2) e 3 luci semplici (sole di chiave, area blu sulla parete KPI, punto ciano sulla consolle), documentate in `out/cave/report.json`. Motivo: con materiali a gradini il bake in texture aggiunge peso e sfumature che rompono l'aspetto cel-shading; la scena è 28,7k triangoli e una sola texture per gli schermi segnaposto (solo nei render). Se serve, il passo naturale è un bake AO nei vertex color di `cave_rock` e `cave_floor`.

## Render
Eevee (Blender 5.x: motore `BLENDER_EEVEE`). Personaggi: materiali toon v2 (N·L su normali personalizzate, emissione), contorni Freestyle a due set (gli inverted hull sono nascosti nei render). Caverna: Shader to RGB con le luci della scena, nebbia volumetrica nel mondo, FX additivi, schermi con contenuti segnaposto generati da `shared/screens.py` (non finiscono nel GLB).

## Cambi v1 → v2 da sapere (frontend)
- `error` è in loop; durate: `waiting` 4,0 s, `error` 2,6 s (le altre invariate).
- Nuovi morph `look_L`, `look_R`, `look_up`; materiali nuovi del volto (`kai_face_iris_top`, `kai_face_nose`, `kai_face_blush_line`, `kai_face_hair_shadow`); `kai_hair_hl` rimosso (l'highlight è nella texture dei capelli).
- I pennarelli sono nella tasca in vita (il petto resta libero per le braccia); braccia un po' più lunghe (+3,5 cm) per tenere il tablet davanti al grembiule senza compenetrazioni.
