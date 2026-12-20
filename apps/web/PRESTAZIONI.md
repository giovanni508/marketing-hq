# Caverna 3D con i 19 eroi: verifica e prestazioni

## Eroi leggeri (unione delle mesh per shader): prima e dopo
Branch `feat/eroi-leggeri`. I GLB non cambiano: l'unione avviene al caricamento (`character-merge.ts`, chiamato da `agent-glb.tsx`;
`?merge=off` la spegne per i confronti). Per ogni eroe le mesh skinnate che si disegnano con lo stesso stato di GPU diventano una
sola `SkinnedMesh` con **un solo scheletro** (prima ogni parte aveva il suo clone dello scheletro, ~70 texture di ossa aggiornate a ogni fotogramma):
- `toon` senza texture: un materiale (`createMergedToonMaterial`) con colore illuminato nel colore di vertice e rapporto ombra/luce + soglia in `aToon`;
  stesso calcolo di prima (luce di camera, soglia, rim e rim acqua);
- `unlit` senza texture (occhi, bocca, fili luminosi) e contorno (`outline`): `MeshBasicMaterial` con colore di vertice;
- parti con `polygonOffset` diverso (livelli del viso) o `side`/`renderOrder` diversi restano in gruppi separati; viso (morph) fuso nel proprio gruppo,
  che prende il nome della prima parte (le tracce dei morph delle altre si tolgono dalle clip con `pruneClips`);
- restano separati capelli con texture, visiera (`glass`), ologrammi e fasci (`hologram`, `additive`: trasparenti, ordine proprio).
Ossa, clip, pezzi che compaiono o spariscono (scala dell'osso: fumetti di Pia, rete di Zeno, mixer di Dario...) non cambiano: sono pesi di vertice.
Il taglio per pixel delle singole parti del LOD non serve piu' (resta il taglio fuori campo e la frequenza ridotta del mixer).
Memoria (giro dei 6 clienti con `#cliente-attivo`, 5 giri, `renderer.info.memory`): la pulizia ora rilascia anche le geometrie unite e gli scheletri clonati
(R3F non libera i `<primitive>`). Prima 320 → 497 geometrie dopo 4 giri (+~59 a giro, misura del revisore); ora 261 geometrie e 123 texture identiche dal giro 1 al 5, 3 texture di
ossa (una per eroe in scena; all'avvio con i 19 erano 19). Le parti non unite usano lo scheletro condiviso dell'eroe.
Atlante di colori, Draco/meshopt/KTX2: nessun guadagno da aggiungere (colori gia' costanti per vertice, Draco + WebP gia' in uso, 2 texture per eroe): peso invariato.

Misure (`node scripts/eroi-misure.mjs <url> --turni=3 --scene=insieme`, build di produzione, Edge GPU, 1440x900, mediana di 3 turni; grezzi in
`screenshots/finale/misure-19-eroi-gpu-prima.json`, `-dopo.json`, `-primo-piano.json`). La macchina e' piu' veloce di quando e' stata scritta la tabella
sotto, quindi il "prima" qui e' rimisurato; sopra ~165 fps il fotogramma e' limitato dal ritmo dello schermo.

| Vista d'insieme, 19 eroi | Draw call prima → dopo | fps prima → dopo | ms di `render` (JS) prima → dopo |
| --- | --- | --- | --- |
| Alta, senza LOD | 1522 → 306 | 64,5 → 156 | n.d. |
| Alta, con LOD | 1522 → 306 | 75,2 → 164 | n.d. |
| Media, senza LOD | 1504 → 288 | 64,1 → 167 | 12,9 → 3,1 |
| Media, con LOD | 1394 → 288 | 80,0 → 167 | 8,7 → 1,8 |
| Bassa, senza LOD | 1458 → 242 | 64,1 → 167 | 12,5 → 1,9 |
| Bassa, con LOD | 1093 → 241 | 90,1 → 167 | 6,8 → 1,9 |

Primo piano su una postazione (7 eroi in campo, un turno): 143 / 125 / 107 draw call (alta / media / bassa), 167 fps (era 594 / 575 / 545 draw call). Triangoli invariati in qualita' alta
(~351 k in vista d'insieme; in bassa +14 % circa, 309 k → 332 k con LOD, perche' le mesh unite non si nascondono piu' una per una dal LOD), GLB invariati (19 file, ~8,9 MB trasferiti), JS del chunk 3D +1 KB. Il tempo per avere tutti i 19 eroi non peggiora (2,0-2,5 s).
Per eroe: da ~70 mesh a ~6 (circa 4 draw call a eroe in piu' rispetto alla Caverna da sola).

Aspetto invariato: `scripts/eroi-confronto.mjs` (stessa camera, pose congelate, `?lod=off`) per Kai, Pia, Zeno e Dario in `idle`, `working`, `celebrate`: nell'area
dell'eroe la differenza prima/dopo e' 0 px sopra la soglia, tranne le palpebre (sbattere casuale: gli occhi chiusi in un fotogramma e aperti nell'altro). Confronti in
`screenshots/eroi-leggeri/` (riga alta prima, riga bassa dopo). `eroi-verifica.mjs`: 19/19 GLB, clip `working`/`talking`/`celebrate` partono, pezzi di lavoro nascosti fuori da `working`
(fumetti di Pia visibili nella posa finale di `celebrate`, per disegno), nessun errore in console. Resta solo il warning "THREE.Clock deprecated" di `@react-three/fiber`
(libreria, non nostro codice: sparira' aggiornando R3F).

Misure precedenti (prima dell'unione delle mesh):

Ultima misura con `node scripts/eroi-misure.mjs <url> --turni=3` su `pnpm build` + `next start` (Edge con GPU vera, ANGLE/d3d11, 1440x900).
Grezzi e mediane in `screenshots/finale/misure-19-eroi-gpu.json`; verifica dei GLB e delle clip in `screenshots/finale/verifica-eroi.json`
(`node scripts/eroi-verifica.mjs <url>`, Playwright). Le immagini sono in `screenshots/finale/`.

## Verifica dei 19 eroi (Playwright)
- **GLB**: 19 su 19 rispondono 200 e compaiono in scena; nessun errore in console.
- **Clip**: per ogni eroe `working`, `talking` e `celebrate` partono quando cambia lo stato (azione attiva con peso pieno, tempo che avanza;
  `celebrate` è a ripetizione singola); lo stesso per `idle`, `waiting` ed `error`. Lo stato si forza dal test con
  `window.__hqAgents.get(slug).force('working')` (appiglio di `agent-glb.tsx`), senza toccare i dati.
- **Pezzi solo per `working`**, letti dalle chiavi di scala delle clip e poi sul modello in esecuzione dopo il crossfade (e, in `working`,
  campionando la clip a 16 istanti perché alcuni compaiono a metà): mixer di Dario, rete di Zeno (`net`), collegamento di Bruno (`wlink`),
  spie di Bit (`led_y`, `led_g`) compaiono in `working` e hanno scala 0,001 in tutte le altre clip. **Eccezione per disegno**: i tre fumetti
  di Pia (`chat_1..3`) restano anche nella posa finale di `celebrate` ("ring light alzata con i fumetti", `assets/3d/README.md`); in
  `idle`, `talking`, `waiting` ed `error` sono nascosti. I pezzi che si muovono in posizione (spillatrice di Nina, cavo di Bit, cursori di Dario)
  non hanno scala nascosta per contratto e non rientrano in questo controllo.

## Costo con tutti i personaggi in scena
Con i 19 personaggi la scena passa da ~330 a ~1500 draw call: ogni eroe è ~70 mesh skinnate (una per parte, un materiale ciascuno: 835 materiali
`toon` e 476 `unlit` in tutto) e ~14,5 k triangoli, 351 k triangoli a fotogramma. Senza personaggi la stessa scena fa ~230 fps: il costo è
quasi tutto il numero di draw call (CPU), non i pixel (abbassare la risoluzione non cambia gli fps) né i triangoli.
Contributo di ciascuna voce, misurato spegnendola a turno (una sola sessione, senza LOD): contorni dei personaggi nascosti +10 fps,
mixer fermi +15 fps, personaggi tutti nascosti 38 → 230 fps.

### LOD e qualità adattiva (`character-lod.ts`, `agent-glb.tsx`, `QUALITY_PROFILE.lod`)
- **Fuori dal campo della camera**: il personaggio non si disegna e il suo mixer non gira. Nei primi piani solo i personaggi vicini restano.
- **Piccolo sullo schermo** (sotto ~230 px di altezza: tutta la vista d'insieme): mixer a 30 Hz (media) o 20 Hz (bassa) e parti sotto una soglia di
  pixel nascoste (raggio < 1 px a media, < 2 px a bassa; con isteresi del 25 %, riviste 3 volte al secondo; mai il viso, i contorni, ologrammi e luci).
  Vicino o selezionato: tutto, a ogni fotogramma. `?lod=off` li disattiva (diagnostica e confronti).
- **Qualità adattiva più aggressiva**: il `PerformanceMonitor` scende di un livello sotto 45 fps (prima 28); il passaggio al 2D resta sotto 28 fps
  a "bassa" per due finestre di 2,5 s, quindi 30-45 fps non fanno più cadere la vista al 2D, solo scendere di livello.

| Scena (1440x900) | Livello | fps senza LOD | fps con LOD | Draw call senza → con | Parti nascoste | Personaggi in campo |
| --- | --- | --- | --- | --- | --- | --- |
| Insieme | Alta (bloom, MSAA) | 49 | 51,5 (stessa configurazione: differenza = rumore) | 1522 | 0 | 19 |
| Insieme | Media | 42,7 | 50,8 | 1504 → 1394 | 110 | 19 |
| Insieme | Bassa | 46,7 | 50,8 | 1458 → 1093 | 365 | 19 |
| Primo piano su una postazione | Alta | n.d. | 76 | 594 (era 1522) | 0 | 7 |
| Primo piano su una postazione | Media | n.d. | 78 | 575 | 51 | 7 |
| Primo piano su una postazione | Bassa | n.d. | 132 | 545 | 128 | 7 |

Mediane di 3 turni intercalati (fps = 1000 / mediana dell'intervallo tra fotogrammi). **Il rumore è alto**: la macchina è condivisa e la stessa
configurazione ha dato da 36 a 53 fps tra un turno e l'altro, quindi differenze di 2-3 fps non contano; contano le draw call, che sono deterministiche.
Lettura onesta: in vista d'insieme il LOD toglie fino al 25 % delle draw call e porta tutti i livelli intorno ai 50 fps su questa GPU (prima 35-47 nelle prove precedenti);
nei primi piani il taglio fuori campo vale -61 % di draw call e porta sopra i 75 fps. **Non è ancora a 60 fps stabili in vista d'insieme**: il
collo di bottiglia resta il numero di mesh skinnate. Primo fotogramma (scena pronta): 1,6-1,9 s; tutti i 19 personaggi presenti: 2,2-3,4 s
(localhost; nel frattempo ogni postazione mostra il segnaposto con il guscio del contorno, grazie al `Suspense` per postazione).

### Peso (trasferito)
- 19 GLB degli eroi 8,9 MB (~470 KB ciascuno, Draco + WebP), Caverna 2,4 MB (GLB + lightmap), decoder Draco 74 KB, JS del chunk 3D ~0,7 MB:
  **~12 MB** per la vista 3D (la v3 con il solo Kai era ~3,6 MB). In 2D e sul telefono non si scarica nulla di tutto questo.
- Con una rete lenta i personaggi arrivano a mano a mano (i segnaposto restano fino al GLB).

### Ancora da fare, in ordine di resa
1. ~~**Unire le mesh skinnate di ciascun eroe per shader**~~ (fatto, vedi in cima; testo originale) (stesso scheletro): ~70 draw call per personaggio diventerebbero ~10 e la vista d'insieme
   supererebbe i 150 fps. Serve un materiale `toon` con i colori `lit`/`shade` per vertice (oggi sono uniform per materiale) e il controllo a
   schermo che non cambi nulla; restano separati viso (morph), contorno, ologrammi e i livelli del viso con `polygonOffset`.
2. Caricare prima i personaggi in `working` e i più vicini alla camera, gli altri dopo il primo fotogramma.
3. LOD vero (una mesh più povera per i 19 lontani) richiede nuovi GLB dal reparto 3D; non si può ottenere dal solo codice.

---

# Caverna 3D v3 (realistica, solo Kai): misure di prestazione (precedente)

Misure con `node scripts/eroi-shots.mjs --misure` su `pnpm build && pnpm start` (Edge, 1440x900, scena d'insieme). Fps = frame di
`requestAnimationFrame` in 5 secondi; "primo fotogramma" = `performance.mark('hq-cave-ready')` dalla navigazione. Risultati grezzi in
`screenshots/eroi/misure-gpu.json` e `misure-cpu.json` (`PW_SW=1`: SwiftShader, il caso peggiore).

| Livello | GPU: fps | GPU: primo fotogramma | CPU software: fps | Draw call | Triangoli/frame | Programmi |
| --- | --- | --- | --- | --- | --- | --- |
| Alta (bloom, MSAA 4x, coni luce 100%, scintille) | ~233 (rAF non limitato in headless) | ~2,1 s | ~2,9 | 330 | 107 k | 27 |
| Media (niente bloom, coni 55%) | ~228 | ~1,7 s | ~3,3 | 312 | 107 k | 22 |
| Bassa (dpr 1, coni nascosti) | ~232 | ~1,6 s | ~3,4 | 266 | 98 k | 22 |

Le draw call includono i personaggi (Kai e i segnaposto con il guscio del contorno). Con la GPU tutti i livelli superano di molto i 60 fps;
sul rasterizzatore software (3 fps) il 3D non e' usabile a nessun livello: per questo la vista scelta da sola passa al 2D.

## Peso (trasferito, non compresso oltre quanto fa il server)
- `cave.glb` 2,0 MB (Draco, texture WebP), `cave_lightmap.webp` 339 KB, `tony-stark.glb` (Kai eroe) 491 KB, decoder Draco 74 KB.
- JS del chunk 3D (three + R3F + drei + postprocessing + scena) ~665 KB. Si carica solo con la vista 3D (`dynamic`, senza SSR).
- Totale 3D ~3,6 MB contro ~0,5 MB della v2: e' il prezzo del PBR con lightmap. Sul telefono e in 2D non si scarica nulla di tutto questo
  (render di fallback: AVIF ~72 KB, WebP ~125 KB).

## Qualita' adattiva
- Livelli `alta`, `media`, `bassa` (`QUALITY_PROFILE` in `cave-scene.tsx`): costano soprattutto bloom + MSAA (alta), coni dei fari e foschia
  (additivi, molto fill-rate), `dpr` e scintille. Gli ologrammi del globo e del terreno restano a tutti i livelli.
- Partenza in base al dispositivo (`detectQuality`): core/memoria; rasterizzatore software (SwiftShader, llvmpipe) rilevato da
  `WEBGL_debug_renderer_info` => vista 2D con motivo "dispositivo leggero".
- In `auto` il `PerformanceMonitor` (soglia 28 fps, ignora i primi 6 s di compilazione shader) scende di un gradino alla volta;
  solo se a `bassa` gli fps restano sotto soglia per due finestre di 2,5 s passa al 2D. Sotto `?vista=3d` o con livello scelto a mano
  non passa al 2D per lentezza. Selettore "Qualita' 3D" sotto la scena (Automatica / Alta / Media / Bassa), ricordato in `localStorage`.
- `prefers-reduced-motion`, telefono (< 768 px) e WebGL assente restano sul 2D come prima.
- Ancora da fare se serve: LOD dei segnaposto lontani, unire contorno e corpo dei segnaposto, comprimere la lightmap con meno isole.

## Clic e ripiego sul 2D ("WebGL non disponibile" dopo il primo clic)
Non riprodotto con clic reali del mouse (Edge con GPU e con SwiftShader, 1440 e 1100 px): la scena resta in 3D (`eroi-shots.mjs` lo verifica).
Cause plausibili nel pannello browser dell'app, corrette per prudenza:
1. Il contesto WebGL usato solo per verificare il supporto non veniva rilasciato: ora la sonda legge il rasterizzatore e chiama `loseContext()`.
2. Un solo evento `webglcontextlost` portava subito al 2D: ora si attendono 3,5 s per il ripristino (three lo ripristina da solo).
3. Un errore di caricamento della scena (GLB, lightmap) era etichettato "WebGL non disponibile": ora ha un motivo suo ("la scena 3D non si e' caricata").
Se il pannello perde davvero il contesto, il messaggio ora lo dice ("il browser ha chiuso il contesto WebGL") ed e' un limite del pannello, non della pagina.
