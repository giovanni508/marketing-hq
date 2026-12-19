# HQ Lab · Asset 3D (Blender)

Tutto è generato da script Python `bpy` (Blender 5.2 LTS), senza servizi a pagamento.
**Versione v3 "eroi"** (direzione del 2026-12-19, in attesa dell'approvazione di Giovanni): Kai diventa un supereroe
chibi originale e la Caverna diventa una base sci-fi realistica. Nilo resta nello stile v2 finché lo stile nuovo non
è approvato.

## Ricostruire tutto
```
"C:/Program Files/Blender Foundation/Blender 5.2/blender.exe" -b -P assets/3d/scripts/build_all.py
```
Ogni fase gira in un processo Blender separato. Personaggi ~40 s l'uno; Caverna ~6 min (bake con Cycles + 4 render
Cycles: con GPU NVIDIA usa OptiX, senza GPU funziona ma è molto più lenta). Un solo personaggio:
`... -P assets/3d/scripts/build_all.py -- kai` (la Caverna viene comunque ricostruita in coda).
Fasi singole (tutte con `-b --factory-startup -P script.py -- <id>`): `build_character`, `build_animations`,
`check_clips`, `export_glb`, `render_sheet`, `render_avatar`; Caverna: `build_cave`, `bake_cave`, `render_cave`
(`-- --preview` = metà risoluzione, pochi campioni), `export_cave`, `preview_realtime_cave`.

## Struttura
```
assets/3d/
├── blender/       # .blend sorgente (kai, nilo, cave) + cave_lights.json, cave_bake.json
│   └── tex/       # texture PBR generate a ogni build (deterministiche, NON versionate: .gitignore)
├── scripts/       # build_*.py, render_*.py, export_*.py, bake_cave.py, check_clips.py, animations.py
│   │              # styles.py, props.py (look v2), hero.py + anim_hero.py (look da eroe v3)
│   └── shared/    # toon.py, outline.py, geo.py, rig.py, face.py, scene.py, compose.py, fx.py, screens.py,
│                  # envgeo.py, envpbr.py (ambiente con UV in metri), pbr.py (texture PBR procedurali)
├── shared/        # palette.json, stations.json (colori dal catalogo degli agenti)
├── characters/    # kai.json (eroe v3), nilo.json (v2); _archivio/kai_v2.json (riferimento, non costruito)
└── out/           # kai/, nilo/ (GLB, model sheet, avatar, card, animazioni, report, clip_check)
                   # cave/ (cave.glb, cave_lightmap.webp, render, cave_realtime_preview.png, report.json)
```

## Kai eroe (v3)
Stessa base chibi di v2 (2,5 teste, rig comune, volto con 11 shape key, occhi manga, capelli, cel shading a due toni,
contorni Freestyle nei render e inverted hull nel GLB). Il look da eroe è tutto in `scripts/hero.py`, che registra
pezzi nuovi nei registri esistenti (i look v2 non cambiano) e si sceglie da `characters/kai.json` → `hero`:
- **Tuta aderente** corallo (`#E63946`, colore dell'agente) con fianchi e spalle antracite (`#2F323A`), sprone a V
  con filo luminoso acqua (`#5CE6E0`) che punta all'emblema, linee luminose su maniche e cosce, ginocchiere.
- **Emblema originale "mirino"**: placca avorio arrotondata con quattro angoli aperti antracite e un punto corallo
  (inquadratura = annunci e creatività). Non luminoso, nessuna lettera, nessun simbolo esistente.
- **Mantello corto asimmetrico** avorio con interno corallo: lungo a sinistra, corto a destra, pieghe che si aprono
  verso il basso. Tre ossa `cape_01..03` orientate "a gravità" nelle clip (pende anche quando il busto si piega,
  svolazza a onda in `idle`, si gonfia nel salto di `celebrate`).
- **Visore** a fascia trasparente rialzato sulla frangia (gli occhi restano liberi), cintura con fibbia-obiettivo
  luminosa e tasche, polsini da guanto con anello luminoso, guanti e stivali antracite con puntale corallo.
- **Display olografico da polso** (sostituisce il tablet): proiettore sul polsino sinistro, pannello con lo
  storyboard (osso `holo`, figlio di `L_arm_lower`) e fascio di luce; **pennello di luce** nel pugno destro
  (osso `stylus`, stessa presa in tutte le clip). In `celebrate` l'ologramma si chiude (scala dell'osso → 0).
- **Distanza dal supereroe omonimo**: niente armatura, niente rosso-oro, niente luce sul petto, niente elmo o
  maschera, niente pizzetto (elenco `avoid` nel JSON).

Clip (set `hero_holo`, `scripts/anim_hero.py`): `idle` (respiro fiero, mantello che ondeggia), `working` (disegna
lo storyboard sull'ologramma), `talking`, `waiting` (picchietta l'ologramma, poi guarda la camera), `celebrate`
(chiude l'ologramma, si carica, salta col pugno al cielo, atterra in posa da eroe col pugno sul fianco),
`error` (sussulto, ologramma in disturbo, scuote la testa, si gratta la testa).

### Controllo delle clip
`check_clips.py` in modalità automatica: TUTTE le coppie di mesh (270 per Kai) in tutti i fotogrammi, escluse solo
quelle che si toccano già a riposo (capi sovrapposti) e la pelle interna coperta dai vestiti. Il mantello è
controllato contro busto, braccia, gambe, cintura, capelli e ologramma. Il fascio di luce dell'ologramma è escluso
perché non è un solido (`check_ignore` nel JSON). Risultato: 0 compenetrazioni, deriva del pennello 0 mm.

## Contratto con l'app (React Three Fiber)
**kai.glb** (Draco: servono i decoder, `useGLTF` di drei li carica da solo)
- Scala in metri, Y su, origine ai piedi, guarda +Z. Altezza a riposo 1,125 m. 31 ossa.
- Clip: `idle`, `working`, `talking`, `waiting`, `error` in loop (`LoopRepeat`); `celebrate` una volta
  (`LoopOnce` + `clampWhenFinished`: l'ultima posa è la posa da eroe). 30 fps. Ogni clip definisce tutte le ossa
  animate e tutti i morph; l'osso `holo` ha chiavi di scala in tutte le clip (il crossfade riapre l'ologramma).
- Morph target su `kai_face` (invariati): `happy`, `focused`, `surprised`, `worried`, `blink`, `viseme_A`,
  `viseme_O`, `viseme_closed`, `look_L`, `look_R`, `look_up`.
- Materiali (`extras.kind`):
  - `toon` → `MeshToonMaterial` con `gradientMap` a 2 gradini (colore = base color, ombra = `extras.shade_hex`,
    soglia `extras.toon_threshold`), come v2;
  - `unlit` → `MeshBasicMaterial` (volto, occhi). Con `extras.glow = true` (filo luminoso, lenti dei gadget, punta
    del pennello) è luce: escluderlo dal toon e farlo passare nel bloom;
  - `glass` (`kai_visor_lens`) → `MeshBasicMaterial({ color, transparent: true, opacity: extras.opacity, depthWrite: false })`;
  - `hologram` (`screen_kai_holo`, texture dello storyboard inclusa, fondo nero) →
    `MeshBasicMaterial({ map, transparent: true, blending: AdditiveBlending, depthWrite: false, side: DoubleSide })`;
    l'app può sostituire la `map` con una sua `CanvasTexture` (UV 0-1, u da sinistra a destra visto da davanti);
  - `additive` (`fx_kai_holo_beam`, alpha nel colore di vertice `COLOR_0`) → come gli FX della Caverna;
  - `outline` → `kai_outline` con `side: FrontSide` (invariato).
- **Cambi rispetto a v2**: niente più ossa/mesh `tablet` e materiale `screen_kai_tablet`; nuovi `holo` (osso),
  `holo_panel`, `holo_beam`, `cape_01..03`, mesh della tuta (`suit_*`, `cape`, `belt`, `L/R_cuff`, `L/R_boot`,
  `emblem`, `visor_*`). `stylus` resta figlio fisso di `R_hand`.
- Normali personalizzate (testa, volto, capelli): non ricalcolarle nell'app. `polygonOffset` sui materiali del volto.

**cave.glb** (v3 realistica, Draco + texture WebP `EXT_texture_webp`)
- Invariati: oggetti `station_01`…`station_24`; ancore `anchor_station_01`…`24` (stesse posizioni e rotazioni: il
  personaggio va figlio dell'ancora a trasformazione identità e guarda già il centro); materiali `screen_station_XX`,
  `screen_kpi_wall`, `screen_console` (+`_left`, `_right`), `screen_maps`, `screen_maps_wall`, `screen_archive` su
  quad con UV piene 0-1 (u da sinistra a destra visti dal centro); `neon_station_XX` nel colore dell'agente
  (`shared/stations.json`, postazioni 20-24 libere = neon spento); consolle al centro, parete KPI a nord (-Z in
  glTF), sala mappe a SO, archivio a SE. Camera consigliata: posizione (0, 7.6, 15.5), target (0, 2.2, -4), fov ~49°.
- Nuovo: materiali **PBR** (`extras.kind = "pbr"`): baseColorTexture × baseColorFactor, metallicRoughnessTexture,
  normalTexture e **occlusionTexture su `TEXCOORD_1`** (AO cotto con Cycles). Emissivi (`neon`, `lamp`, `screen`)
  con `KHR_materials_emissive_strength`. Vetro `glass` (alpha). FX additivi in due oggetti: `cave_fx_light` (coni
  dei fari, foschia, aloni: servono solo in tempo reale) e `cave_fx_holo` (ologrammi del globo e del terreno).
- **Lightmap** a parte: `out/cave/cave_lightmap.webp` (2048², stessa UV `TEXCOORD_1`), irradianza diffusa cotta con
  le luci della scena (fari, luci radenti, neon, schermi), senza albedo. Scala in `report.json → lightmap.lightmap_scale`.
- Budget: 69,1k triangoli (≤ 120k), 2,5 MB (≤ 8 MB). Tutto il dettaglio in `out/cave/report.json`.

### Cosa deve cambiare nell'app per la Caverna v3
1. **Non applicare il toon ai materiali della Caverna.** Tenere i `MeshStandardMaterial` creati da `GLTFLoader`
   (sono già PBR). Il toon resta solo sui personaggi (`extras.kind = "toon"`).
2. **Lightmap**: caricare `cave_lightmap.webp` con `TextureLoader`, `tex.flipY = false`,
   `tex.colorSpace = SRGBColorSpace`, `tex.channel = 1`; per ogni materiale con `extras.kind === "pbr"`:
   `material.lightMap = tex; material.lightMapIntensity = lightmap_scale * Math.PI` (~15,1 con il bake attuale).
   L'AO è già nel GLB (`aoMap` su `channel = 1`, lo imposta il loader): con la lightmap si può tenere
   `aoMapIntensity` ~0,5.
3. **Luci**: la luce diffusa della Caverna è cotta. In tempo reale niente luci forti sull'ambiente; basta una
   `ambientLight` debolissima (0,05) e le luci leggere che già illuminano i personaggi toon.
4. **Environment map** per i riflessi di metallo e pavimento lucido: `<Environment preset="warehouse" environmentIntensity={0.3} />`
   (o una PMREM di uno sfondo scuro). Senza envMap i metalli risultano neri.
5. **Bloom** sugli emissivi (neon, lampade, schermi, ologrammi): `<EffectComposer><Bloom luminanceThreshold={0.85} intensity={0.6} mipmapBlur /></EffectComposer>`.
   Tone mapping `ACESFilmicToneMapping` (o AgX), `outputColorSpace = SRGBColorSpace`.
6. **Nebbia**: `<fogExp2 attach="fog" args={['#141B33', 0.022]} />` (il render usa un volume vero; in tempo reale la
   sostituiscono nebbia + FX additivi).
7. **FX additivi** (`extras.kind = "additive"`, alpha in `COLOR_0`): `MeshBasicMaterial({ color, vertexColors: true,
   transparent: true, blending: AdditiveBlending, depthWrite: false, side: DoubleSide, opacity: extras.intensity })`,
   `renderOrder` alto. Su mobile si può nascondere `cave_fx_light` e tenere `cave_fx_holo`.
8. **Schermi**: come v2, ma sono emissivi PBR: assegnare la `CanvasTexture` a `emissiveMap` (con `emissive = white`
   e `emissiveIntensity` ~1,5) oppure sostituire il materiale con `MeshBasicMaterial({ map })`.
9. Texture WebP: supportate da `GLTFLoader` senza estensioni aggiuntive. Decoder Draco come per i personaggi.

`out/cave/cave_realtime_preview.png` mostra come appare la Caverna con la sola luce cotta (colore base × lightmap +
emissivi + FX additivi, senza luci dinamiche né volumetriche): è il riferimento per l'aspetto in tempo reale.

## Render
- Personaggi: Eevee, materiali toon (N·L su normali personalizzate, emissione), Freestyle a due set.
- Caverna: **Cycles** (OptiX + denoise, 384 campioni adattivi, ~30-40 s a 1920×1080 su RTX 5070 Ti), AgX "Punchy",
  volume di foschia reale con luci volumetriche, bloom nel compositor. Kai alla postazione 01 resta in cel shading
  con contorni Freestyle (solo sulla sua collezione) e rim acqua dal suo shader toon: stacca dallo sfondo realistico.
  Gli schermi hanno contenuti segnaposto (`shared/screens.py`) solo nei render.

## Texture PBR procedurali (`shared/pbr.py`)
Otto set senza cuciture (roccia, cemento con fori dei tiranti, pavimento lucido a piastrelle, vernice graffiata,
acciaio spazzolato, pannellatura sci-fi con bulloni e feritoie, grigliato, strisce di pericolo), sintetizzati con
rumore spettrale (FFT) e motivi su griglie periodiche, semi fissi. Ogni set: colore base (sRGB), metallic-roughness
(layout glTF) e normal map OpenGL. Le varianti di colore (antracite, grigio, corallo, giallo industriale) sono il
`baseColorFactor`: le stesse immagini servono a più materiali. UV in metri reali (`shared/envpbr.py`).

## Ritratti
Direzione approvata da Giovanni (decisione 80): **chibi in tuta da eroe**, stesso stile, fondo e inquadratura di Kai.
15 supereroi ORIGINALI, uno per postazione, ognuno con modello fino a mezzo busto (in realtà costruito intero) sulla
base riggata comune, capelli, tuta nel colore dell'agente con un secondo colore d'accento, emblema del ruolo e oggetto
di ruolo. Nessun costume, simbolo, maschera, elmo, palette o tratto riconoscibile di supereroi esistenti: ogni JSON ha
l'elenco `avoid` di ciò che è stato evitato apposta; gli emblemi sono forme geometriche nuove, mai lettere.

| Post. | Agente | Eroe | Tuta (colore · accento) | Sagoma | Oggetto di ruolo | Emblema |
|---|---|---|---|---|---|---|
| 05 | bruce-wayne | **Teo** · Analisi concorrenza | argento · blu notte | ciuffo spazzato, monocolo ribaltabile sulla tempia | binocolo olografico | lente di cannocchiale |
| 06 | peter-parker | **Lin** · Sito e SEO | acqua · grafite | capelli spettinati con ciocca acqua, cuffie al collo | laptop olografico | lente su griglia |
| 07 | wanda-maximoff | **Sole** · Social | magenta · menta | coda laterale alta | smartphone su gimbal | calendario con scintilla |
| 08 | kara-danvers | **Pia** · Community e reel | rosa · turchese | due codini bassi, fermaglio | ring light | anello di fumetti di chat |
| 09 | bruce-banner | **Gus** · KPI | grigio · verde | capelli a punte, visiera verde da contabile | calcolatrice olografica | istogramma |
| 10 | steve-rogers | **Rio** · Assistenza | azzurro · arancio | ciuffo alto (pompadour), cuffietta con microfono | campanello da banco | cuffia con onda |
| 11 | natasha-romanoff | **Vera** · Preventivi e fatture | rosa antico · crema | caschetto blu notte con frangia, penna dietro l'orecchio | fattura olografica | ricevuta con spunta |
| 12 | dinah-lance | **Eco** · Voce | viola · giallo | capelli lunghi a onde, cuffie da studio | microfono | onda sonora |
| 13 | oliver-queen | **Dario** · Budget | lime · blu | nodo alto sulla testa | salvadanaio olografico | cursori da mixer |
| 14 | barry-allen | **Nina** · Ufficio | ambra · blu | grande afro puff con fascia | cartelline e spillatrice | cartellina con spunta |
| 15 | diana-prince | **Ada** · Traduzioni | indaco · corallo | treccia laterale argento, occhiali tondi (niente bracciali) | dizionari | due fumetti con "alfabeti" inventati |
| 16 | victor-stone | **Bit** · Connessioni | ciano · arancio | berretto a maglia con pompon | bobina di cavo e tester | spina-connettore |
| 17 | stephen-strange | **Iris** · Landing, funnel ed email | lilla · oro chiaro | caschetto mosso rosa, basco | pennello e busta olografica | imbuto con busta |
| 18 | giovanni | **Bruno** · Costruttore GHL | pesca · grafite | caschetto da cantiere con visiera e luce | cassetta di blocchi-workflow | blocchi collegati |
| 19 | nick-fury | **Zeno** · Orchestratore | bianco ghiaccio · indaco | criniera da direttore d'orchestra | bacchetta con scia di nodi | rete di nodi |

Tavola della squadra (Kai + 15, con il controllo a 64 px): `out/team/team_ritratti.png`.

### Ricostruire
```
"C:/Program Files/Blender Foundation/Blender 5.2/blender.exe" -b -P assets/3d/scripts/portrait_build_all.py
"C:/Program Files/Blender Foundation/Blender 5.2/blender.exe" -b -P assets/3d/scripts/portrait_build_all.py -- teo lin
```
~15-25 s a ritratto (modello + render), poi la tavola. Fasi singole (`-b --factory-startup -P script.py -- <id>`):
`portrait_build.py` (modello), `portrait_render.py` (`--quick` = render ridotti, senza card), `portrait_team.py`.

### File
- `characters/ritratti/<id>.json`: colori (`color` = agente, `hero.main/secondary/cream/glow/dark`), pelle, occhi,
  volto, capelli (`hair.style` = `rt_*`), `emblem`, `headwear`, `prop`, `pose`, `expression`, `chips` della card, `avoid`.
- `scripts/portrait_build.py`: stessa costruzione di `build_character.py` (riusa base, materiali, tuta e cintura di
  `hero.py`) con i pezzi nuovi; l'emblema di `hero.top_hero_suit` viene sostituito da quello del ruolo.
- `scripts/portrait_hair.py`: 15 acconciature `rt_*` con gli stessi pezzi dei capelli di Kai e Nilo (calotta + ciocche
  lenticolari, normali miste guscio/sezione, angel ring) più ciocche libere, code, treccia, chignon, afro puff.
- `scripts/portrait_gear.py` + `portrait_emblems.py`: copricapi e accessori della testa (monocolo, cuffie, cuffietta,
  visiera, caschetto, berretto, basco, occhiali, fermaglio, fascia, penna) e i 15 emblemi a strati (niente facce
  complanari sovrapposte: niente linee Freestyle spurie).
- `scripts/portrait_props.py`: pose del ritratto e oggetti di ruolo. Ogni oggetto ha un osso `prop_L`/`prop_R` figlio
  della mano (come il tablet di Kai v2): il rig lo porta in qualunque posa. Gli ologrammi usano lo stesso linguaggio
  dell'ologramma da polso di Kai (proiettore sopra il pugno, fascio additivo, pannelli con schermate solo grafiche).
- `scripts/portrait_render.py`, `portrait_team.py`, `portrait_build_all.py`.
- `out/ritratti/<id>/`: `<id>.blend` (modello riggato, texture impacchettate), `avatar_1024.png`, `card.png` (1200×720,
  come Kai: al posto delle clip le chip del personaggio), `viste.png` (fronte, 3/4, profilo, retro nella posa del
  ritratto), `report.json` (triangoli, ossa, mesh, materiali), `render_qa.json` (linee spurie tolte: 0 = pulito).

### Da personaggio-ritratto a personaggio intero
Il modello è già intero (gambe, stivali, cintura) e usa l'armatura comune (26 ossa, più `prop_L`/`prop_R` per l'oggetto), le 11 shape key del
volto e la tuta di `hero.py`. Per portarlo al livello di Kai mancano: le clip (un set in `anim_*.py` per l'oggetto
di ruolo), `check_clips`, l'export GLB e il model sheet. La posa del ritratto è salvata nell'armatura
(`portrait_pose`) e nel JSON (`pose`), non come clip.
