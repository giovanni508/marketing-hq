# Caverna 3D v3 (realistica, eroi): misure di prestazione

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
