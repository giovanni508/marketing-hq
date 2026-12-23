# HQ Lab · Asset 3D (Blender)

Tutto è generato da script Python `bpy` (Blender 5.2 LTS), senza servizi a pagamento.
**Versione v3 "eroi"**, approvata da Giovanni (decisione 80: "chibi in tuta da eroe", Caverna realistica). **Tutti i 19
eroi sono personaggi completi** (rig, 11 morph, 6 clip, GLB, model sheet, avatar, card, striscia animazioni): **Kai**,
**Nilo**, **Mira**, **Orso**; dalla seconda ondata **Teo**, **Iris**, **Sole**, **Gus**, **Rio**, **Lin**, **Ada**, **Vera**;
dalla terza ondata **Pia**, **Eco**, **Dario**, **Nina**, **Bruno**, **Zeno**, **Bit**. I ritratti (sezione Ritratti)
restano la fonte del design. Tavole: `out/team/team_completi.png` (i primi quattro), `team_ondata2.png`,
`team_ondata3.png` e `team_tutti.png` (i 19 a figura intera, per postazione). La vecchia configurazione v2 di Nilo è in
`characters/_archivio/nilo_v2.json`.

## Ricostruire tutto
```
"C:/Program Files/Blender Foundation/Blender 5.2/blender.exe" -b -P assets/3d/scripts/build_all.py
```
Ogni fase gira in un processo Blender separato. Personaggi ~40 s l'uno, poi le tavole `render_team.py` (e
`render_team.py -- ondata2`, `-- ondata3`, `-- tutti`); Caverna ~6 min (bake con Cycles + 4 render
Cycles: con GPU NVIDIA usa OptiX, senza GPU funziona ma è molto più lenta). Un solo personaggio:
`... -P assets/3d/scripts/build_all.py -- kai` (la Caverna viene comunque ricostruita in coda).
Fasi singole (tutte con `-b --factory-startup -P script.py -- <id>`): `build_character`, `build_animations`,
`check_clips`, `export_glb`, `render_sheet`, `render_avatar`; Caverna: `build_cave`, `bake_cave`, `render_cave`
(`-- --preview` = metà risoluzione, pochi campioni), `export_cave`, `preview_realtime_cave`.

**Porte dell'ingresso** (decisione 578), circa 1 minuto, solo immagini e niente GLB:
`... -b --factory-startup -P assets/3d/scripts/render_porte.py` scrive ante, catenaccio e volano in `out/porte/` (i PNG non
sono versionati), poi `node apps/web/scripts/porte.mjs` li porta in `apps/web/public/images/porte/`. Le misure stanno in
`out/porte/misure.json`: se si spostano i catenacci va cambiato anche `BOLTS` in
`apps/web/src/components/ingresso/porte.tsx`.

## Struttura
```
assets/3d/
├── blender/       # .blend sorgente (kai, nilo, mira, orso, cave) + cave_lights.json, cave_bake.json
│   └── tex/       # texture PBR generate a ogni build (deterministiche, NON versionate: .gitignore)
├── scripts/       # build_*.py, render_*.py, export_*.py, bake_cave.py, check_clips.py, animations.py
│   │              # styles.py, props.py (look v2), hero.py + anim_hero.py (look da eroe v3, Kai)
│   │              # hero_props.py + anim_cast.py (oggetti e clip di Nilo, Mira, Orso), render_team.py
│   │              # anim_wave2.py (seconda ondata), anim_wave3.py + wave3_props.py (terza ondata), charcfg.py
│   └── shared/    # toon.py, outline.py, geo.py, rig.py, face.py, scene.py, compose.py, fx.py, screens.py,
│                  # envgeo.py, envpbr.py (ambiente con UV in metri), pbr.py (texture PBR procedurali)
├── shared/        # palette.json, stations.json (colori dal catalogo degli agenti)
├── characters/    # kai.json, nilo.json, mira.json, orso.json (eroi v3); _archivio/ (kai_v2, nilo_v2: non costruiti)
│                  # teo, iris, sole, gus, rio, lin, ada, vera .json (seconda ondata: `base` = il loro ritratto)
│                  # pia, eco, dario, nina, bruno, zeno, bit .json (terza ondata: `base` + `work_props`)
│                  # ritratti/ (15 ritratti, vedi sotto)
└── out/           # <id>/ dei 19 completi (GLB, model sheet, avatar, card, animazioni, report, clip_check)
                   # team/ (team_completi, team_ondata2, team_ondata3, team_tutti, team_ritratti .png)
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
`check_clips.py` in modalità automatica: TUTTE le coppie di mesh in tutti i fotogrammi delle 6 clip, escluse solo
la pelle interna coperta dai vestiti e le coppie che si toccano **sia** nella posa di riposo **sia** nel primo
fotogramma di `idle` (capi sovrapposti, oggetto nel pugno). Un oggetto che a riposo sfiora la gamba ma in posa è
sollevato resta quindi controllato. I contatti voluti tra oggetti che cambiano mano stanno in `contacts` nel JSON
(Mira: evidenziatore nella mano destra, pagina che esce dal rotolo; Orso: scheda nella mano e nel cassetto); le mesh
che non sono solidi in `check_ignore` (il fascio dell'ologramma di Kai). Il mantello di Kai, la sciarpa di Nilo, la
mantellina e le trecce di Mira e lo schedario volante di Orso sono controllati contro tutto il resto.

| | coppie controllate | compenetrazioni | deriva della presa |
|---|---|---|---|
| Kai | 270 | 0 | pennello 0 mm |
| Nilo | 265 | 0 | penna e timbro 0 mm |
| Mira | 287 | 0 | (tazza ed evidenziatore cambiano mano: n/d) |
| Orso | 332 | 0 | lente 0 mm |

## Nilo, Mira e Orso eroi (v3)
Stessa base e stesso look di Kai: `hero.py` è generale (pannelli della tuta, emblemi, stivali, corporatura e i pezzi
nuovi si scelgono dal JSON → `hero` e `outfit.extras`), gli oggetti di ruolo sono in `hero_props.py`, le clip in
`anim_cast.py` (set `hero_nilo`, `hero_mira`, `hero_orso`). Le sciarpe e le mantelline usano `chain_wind`: catena
di ossa orientata in assoluto (gravità + vento), come il mantello di Kai. `celebrate` finisce sempre in posa da eroe.

| | Nilo · Recensioni (02, clark-kent) | Mira · Briefing (03, charles-xavier) | Orso · Apprendimento e classificazione (04, alfred) |
|---|---|---|---|
| Tuta | pervinca `#5577F1`, fascia in vita e spalle blu notte, guanti e stivali avorio | giallo pallido `#EAE586`, spalle e stivali verde-acqua `#1E8C7E` | menta `#55F1A8`, pettorina e fianchi verde bosco, corporatura +6% |
| Emblema (originale) | fumetto di dialogo avorio con una stellina dorata | sole che sorge su una linea d'orizzonte, medaglione tondo | cassetto di schedario con una scintilla, medaglione tondo |
| Sagoma | ricci rame, **sciarpa lunga avorio** che svolazza (niente mantello) | **trecce lunghe** con mollettine a sole, **mantellina corta col cappuccio** | **berretto di lana a coste** con lampadina, occhiali tondi alzati, **schedario volante** |
| Oggetti | blocco note olografico a fumetto, penna di luce a scomparsa, timbro a stella sulle nocche del guanto | giornale olografico con grafici (si srotola), tazza fumante luminosa, penna-evidenziatore di luce | schedario volante che si illumina, lente d'ingrandimento, scheda; cintura a tasche con cartellini |
| `working` | scrive, ritira la penna e timbra: resta una stella di luce | sfoglia due volte e sottolinea due righe | legge con la lente, lo schedario arriva sotto la mano e accoglie la scheda, nuova scheda dalla tasca |
| `celebrate` (posa finale) | pugno sul fianco, blocco alzato accanto alla testa | rotolo alzato a torcia, tazza in brindisi | pugno sul fianco, lente davanti all'occhio, schedario acceso sopra la spalla |
| Evitato (`avoid`) | mantello, lettere o forme a rombo/scudo, blu-rosso, stivali rossi, occhiali squadrati, ricciolo sulla fronte | testa rasata, sedia a rotelle, elmi o caschi con cavi, simboli a X (anche il vapore: volute parallele), abito formale, giallo-blu delle divise di squadra | frac o livrea, baffi, gentiluomo anziano, vassoio, guanti bianchi, pipistrelli, cintura gialla a scomparti |
| GLB | 14.639 triangoli, 1,15 MB, 33 ossa | 14.974 triangoli, 1,32 MB, 37 ossa | 14.778 triangoli, 1,11 MB, 30 ossa |

Pezzi nuovi in `hero.py`: `hero.panels` (`sides` Kai, `waist` Nilo, `shoulders` Mira, `bib` Orso), `collar`, `yoke`,
`sleeve_cap`, `bulk`, `boot` (materiali degli stivali), emblemi `speech_star` / `sunrise` / `drawer_spark` (più
`viewfinder` di Kai, invariato), extra `scarf_long`, `rain_capelet`, `pocket_belt`, headwear `beanie_lamp`,
`goggles_up`. In `styles.py`: capelli `long_braids` + `sun_clip` (ripresi dal WIP di Mira) e `messy_beanie`.

## Seconda ondata: Teo, Iris, Sole, Gus, Rio, Lin, Ada, Vera (v3)
Gli otto ritratti diventano personaggi completi **senza cambiare design**: `characters/<id>.json` contiene solo
`"base": "ritratti/<id>.json"` e i campi del personaggio intero (clip, palette e nota del model sheet, controllo
delle clip, `tri_budget`); `scripts/charcfg.py` fonde i due file e tutti gli script lo usano (colori, emblema, oggetto
di ruolo ed elenco `avoid` restano in un solo posto). `build_character.py` delega a `portrait_build.build_model`
(stesso modello del ritratto, salvato in `blender/<id>.blend`); il contorno a inverted hull si decima quanto serve per
stare nel budget del GLB (rapporto salvato sull'armatura, `outline_ratio`). Le clip stanno in `scripts/anim_wave2.py`
(set `hero_<id>`).

- **L'oggetto segue la mano**: resta sull'osso fisso `prop_L`/`prop_R` figlio della mano (deriva della presa 0 mm).
  `hold` rimette la mano nella posa del ritratto rispetto al busto (`spine_02`), con spostamento e rotazione;
  `work_hold`/`work_wrist` portano l'oggetto davanti al petto per lavorarci (spalle in avanti come Nilo che scrive);
  l'altra mano lavora con la **punta reale del guanto** (`touch_surface`: polso lungo la normale della superficie,
  qualche millimetro di gioco).
- Clip comuni parametrizzate (`Hero`): `idle`, `talking`, `waiting`, `error` (sussulto, mano libera aperta),
  `celebrate` (salto, atterraggio **in piedi** a gambe larghe, un solo pugno sul fianco, oggetto mostrato in alto);
  `working` è propria di ognuno. `post()` smorza le ciocche (caschetto di Vera) o lega per un attimo la treccia di Ada
  al busto mentre scuote la testa.
- `avoid` rispettato anche nella recitazione: niente atterraggi accovacciati con la mano a terra, braccia a X, due mani
  sui fianchi, gesti a dita piegate, cerchi tracciati in aria, pugni che schiacciano, oggetti alzati come scudi.

| | working | celebrate (posa finale) | GLB | coppie controllate |
|---|---|---|---|---|
| Teo · 05 | perlustra col binocolo di luce, mette a fuoco con due colpetti sull'anello dell'obiettivo | pugno sul fianco, binocolo accanto alla testa | 14.904 tri, 0,96 MB | 226 |
| Iris · 17 | dipinge l'imbuto sulla busta di luce (V dritta), due tocchi al sigillo | pennello alzato come una torcia, busta in alto | 14.441 tri, 0,98 MB | 274 |
| Sole · 07 | reel in stile vlog: gimbal a braccio teso, parla al telefono gesticolando | pugno sul fianco, telefono in alto | 14.470 tri, 0,96 MB | 207 |
| Gus · 09 | batte sei tasti della calcolatrice di luce, preme "=", controlla e annuisce | pugno sul fianco, calcolatrice in alto | 14.635 tri, 0,95 MB | 297 |
| Rio · 10 | due colpetti al campanello, parla nel microfono, invita ad accomodarsi | pugno sul fianco, campanello alzato come un trofeo | 14.027 tri, 0,93 MB | 201 |
| Lin · 06 | laptop di luce girato di lato, batte sulla tastiera, legge la pagina | pugno sul fianco, pagina in alto | 14.871 tri, 0,96 MB | 274 |
| Ada · 15 | gira i dizionari per leggerne il dorso, li avvicina e legge (la treccia davanti alla spalla sinistra lascia tranquillo il braccio sinistro) | un solo pugno sul fianco, dizionari in alto | 14.015 tri, 0,95 MB | 167 |
| Vera · 11 | spunta le sei righe della fattura di luce e firma con una spunta grande | pugno sul fianco, fattura in alto | 13.774 tri, 0,96 MB | 252 |

Tutti: 0 compenetrazioni in tutti i fotogrammi delle 6 clip (`check_clips.py`, modalità automatica), 27 ossa (Iris 28:
pennello e busta), altezza ~1,13 m, rubrica ≥ 4,5 su ogni voce in `out/<id>/report.json → rubric` (giri e difetti
residui inclusi). Postazioni collegate in `shared/stations.json` (`character`/`character_id`, rigenerato da
`sync_stations.py`): 05 Teo, 06 Lin, 07 Sole, 09 Gus, 10 Rio, 11 Vera, 15 Ada, 17 Iris (stessi numeri dei ritratti
e del catalogo degli agenti; 20-24 restano libere).

**Contratto con l'app**: lo stesso di nilo/mira/orso.glb qui sotto. Ossa in più: `prop_L` e/o `prop_R` (figlie fisse
della mano, nessuna chiave). Materiali: `hologram` (`screen_<id>_holo`: calcolatrice di Gus, laptop di Lin, fattura di
Vera), `hologram_solid` (binocolo di Teo, busta di Iris: `MeshBasicMaterial` trasparente, `extras.opacity`), `additive`
(`holo_beam_*`, alpha in `COLOR_0`), luce `unlit` + `glow` (lenti dei proiettori, schermo del telefono di Sole).

## Terza ondata: Pia, Eco, Dario, Nina, Bruno, Zeno, Bit (v3)
Stesso metodo della seconda ondata: `characters/<id>.json` con `"base": "ritratti/<id>.json"` (design, colori,
emblema, oggetto di ruolo e `avoid` identici al ritratto approvato), clip in `scripts/anim_wave3.py` (set `hero_<id>`,
stessa grammatica di `anim_wave2.py`, di cui riusa `Hero`, `hold`, `work_hold`, `touch_surface`, le clip comuni). Novità:

- **`work_props: true`** nel JSON: `portrait_build.build_model` chiama `scripts/wave3_props.py`, che aggiunge ossa e
  pezzi che esistono **solo nel personaggio intero** (il ritratto non cambia): fumetti di chat di Pia (`chat_1..3`),
  mixer di luce di Dario (`mixer`, `fader_1..3`) e moneta su un osso proprio (`coin`), spillatrice di Nina staccata
  dalla pila (`stapler`, stessa geometria), blocco crema di Bruno staccato dalla cassetta (`wblock`) e collegamento di
  luce (`wlink`), rete di nodi di Zeno (`net`, `node_1..5`), spina, cavo a due tratti allungabili e spie del tester di
  Bit (`plug`, `cable_1..2`, `led_y`, `led_g`).
- **Extras in tutte le clip**: le ossa dei pezzi del lavoro hanno chiavi (scala) in TUTTE le clip; fuori da `working`
  restano a riposo o nascoste (scala 0,001), così il crossfade dell'app non lascia fumetti, mixer o nodi a metà.
- **Presa fissa (`Grip`)** per gli oggetti che cambiano posto (spillatrice, blocco, spina): si decide dove va
  l'oggetto, la mano lo raggiunge con l'IK e l'oggetto si rimette sulla mano reale (nessuno scivolamento); a fine
  clip torna esattamente al suo posto.
- `avoid` rispettato anche nella recitazione, più un elenco `avoid_motion` nel JSON del personaggio: niente pose in
  volo né pugno al cielo per Pia, niente urla o onde dalla bocca per Eco, niente pose da arciere per Dario (le mani
  lavorano vicine davanti al petto), niente scie, fulmini o scatti per Nina, niente braccia conserte, mani dietro la
  schiena o dita puntate per Zeno, niente parti cibernetiche o cavi dal corpo per Bit.
- Budget: se i pezzi minuti (≤ 120 facce) tengono il GLB fuori budget, `portrait_build` toglie il loro guscio di
  contorno (`outline_dropped` sull'armatura; nei render il contorno è Freestyle). Per Bit le 14 spire della bobina
  sono rifatte con 12 lati invece di 20 (stesso disegno): il ritratto era già a 14.974 triangoli senza contorno.
- `render_common.render_shot`: se la pulizia trova una linea spuria di Freestyle (bordi aperti di chignon e afro puff)
  lo scatto si rifà con *Face Smoothness* e, se non basta, senza linee di bordo; i render già puliti non cambiano.

| | working | celebrate (posa finale) | GLB | coppie controllate |
|---|---|---|---|---|
| Pia · 08 | alza la ring light, saluta, tre fumetti di chat escono dal telefono e lei reagisce a ognuno | salto senza pugno al cielo, pugno sul fianco, ring light alzata con i fumetti | 14.835 tri, 1,08 MB, 30 ossa | 279 |
| Eco · 12 | canta al microfono con le cuffie, nota lunga a occhi chiusi, la mano libera accompagna | microfono alzato come un trofeo, pugno davanti al petto (capelli lunghi fino ai fianchi) | 14.800 tri, 1,01 MB, 27 ossa | 196 |
| Dario · 13 | alza tre cursori del mixer di luce, la moneta cade nel salvadanaio | pugno sul fianco, salvadanaio alzato | 14.610 tri, 1,09 MB, 32 ossa | 336 |
| Nina · 14 | pareggia la pila, spilla due volte sull'angolo e rimette la spillatrice | pugno sul fianco, cartelline alzate | 13.330 tri, 1,01 MB, 28 ossa | 226 |
| Bruno · 18 | incastra il blocco crema sopra il verde, si accende il collegamento, lo rimette a posto | pugno sul fianco, cassetta alzata | 14.348 tri, 1,06 MB, 29 ossa | 251 |
| Zeno · 19 | la bacchetta tocca a tempo i cinque nodi della rete, accordo finale col crescendo | pugno sul fianco, bacchetta in alto | 14.731 tri, 1,08 MB, 33 ossa | 364 |
| Bit · 16 | srotola il cavo, infila la spina nel tester, la spia passa da gialla a verde | pugno sul fianco, bobina alzata | 14.838 tri, 1,12 MB, 32 ossa | 305 |

Tutti: 0 compenetrazioni in tutti i fotogrammi delle 6 clip (`check_clips.py`, modalità automatica; i contatti voluti
sono in `contacts` nel JSON: mano-oggetto preso, moneta nella fessura, spina nella presa, scia di luce nella rete di
luce), deriva della presa 0 mm, rubrica ≥ 4,5 su ogni voce in `out/<id>/report.json → rubric` (giri e difetti residui
inclusi). Postazioni collegate in `shared/stations.json`: 08 Pia, 12 Eco, 13 Dario, 14 Nina, 16 Bit, 18 Bruno, 19 Zeno
(stessi numeri dei ritratti, del catalogo e della Caverna; 20-24 restano libere). `sync_stations.py` legge le voci da
`const ENTRIES` del catalogo (formato con gli eroi).

**Contratto con l'app**: lo stesso della seconda ondata. Ossa in più (oltre a `prop_L`/`prop_R`): quelle elencate
sopra. Chiavi di **scala** in tutte le clip: `chat_1..3` (Pia), `mixer`, `coin` (Dario), `wlink` (Bruno), `net`,
`node_1..5` (Zeno), `led_y`, `led_g` (Bit); `cable_1..2` di Bit hanno una scala **non uniforme** (si allungano lungo
l'osso) solo in `working`. Ossa animate fotogramma per fotogramma anche in posizione: `stapler` (Nina), `wblock` (Bruno),
`plug` (Bit), `fader_1..3` (Dario). Materiali: `hologram_solid` (mixer di Dario), luce `unlit` + `glow` (spie di Bit,
nodi di Zeno, collegamento di Bruno), il resto `toon`.

## Contratto con l'app (React Three Fiber)
**nilo.glb, mira.glb, orso.glb**: stesso contratto di kai.glb qui sotto (metri, Y su, origine ai piedi, guarda +Z,
clip e loop uguali, 30 fps, morph `<id>_face` con gli stessi 11 nomi, materiali per `extras.kind`). Differenze:
- ossa in più: Nilo `notepad`, `stamp_mark`, `pen`, `stamp`, `scarf_01..03`; Mira `braid_L/R_01..02`, `newspaper`,
  `news_page`, `capelet_01..02`, `mug`, `steam`, `highlighter`; Orso `lens`, `drawer`, `drawer_glow`, `card`.
- ossa con chiavi di scala in TUTTE le clip (il crossfade non lascia oggetti nascosti): Nilo `pen` (penna a scomparsa)
  e `stamp_mark` (stella di luce); Mira `news_page`, `steam` e le trecce; Orso `card` e `drawer_glow`.
- ossa figlie di `root` animate fotogramma per fotogramma (passano da una mano all'altra): Mira `mug`, `highlighter`;
  Orso `drawer` (lo schedario vola da solo) e `card`.
- `hologram` (come `screen_kai_holo`): `screen_nilo_note` (pagina a fumetto), `screen_mira_news` (giornale);
  `glass`: `orso_visor_lens` (lenti degli occhiali e della lente d'ingrandimento); luce (`unlit` + `glow`):
  `nilo_stamp_light`, `mira_mug_light`, `mira_steam`, `orso_lamp_light`, `orso_card_tab_light`, `orso_drawer_light`,
  più `<id>_glow` delle linee della tuta.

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

Tavola della squadra (Kai + 15, con il controllo a 64 px): `out/team/team_ritratti.png`. Tutti i 15 sono ora anche
personaggi completi (sezioni Seconda e Terza ondata): il ritratto resta la fonte del design.

Correzioni (seconda ondata): ciuffo di Rio a ciocche strette alternate col colore d'accento (di fronte non è più un
blocco scuro); busta di Iris oro chiaro al 62% e fattura di Vera "boost" (fondo pieno, righe chiare, spunta bianca):
gli ologrammi si leggono anche su fondo chiaro; caschetto di Bruno con una costola bassa nel colore del guscio solo
dalla sommità al retro (prima una fascia grafite dalla visiera alla nuca che da piccolo sembrava un manico);
impugnatura del gimbal di Sole che finisce dentro il pugno.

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
Fatto per la seconda ondata (vedi sopra): basta `characters/<id>.json` con `base` e un set di clip in `anim_wave2.py`.
Il modello è già intero (gambe, stivali, cintura) e usa l'armatura comune (26 ossa, più `prop_L`/`prop_R` per l'oggetto), le 11 shape key del
volto e la tuta di `hero.py`. Per portarlo al livello di Kai mancano: le clip (un set in `anim_*.py` per l'oggetto
di ruolo), `check_clips`, l'export GLB e il model sheet. La posa del ritratto è salvata nell'armatura
(`portrait_pose`) e nel JSON (`pose`), non come clip.
