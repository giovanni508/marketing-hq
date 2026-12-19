# Caverna 3D: misure di prestazione

Misurate con `node scripts/cave-shots.mjs http://localhost:3100 --misure` su `pnpm build && pnpm start` (Edge headless, 1440x900).
Fps = frame di `requestAnimationFrame` in 5 secondi; "pronta" = `performance.mark('hq-cave-ready')`, dal caricamento della pagina al primo fotogramma con il GLB della Caverna montato.

| Misura | GPU (ANGLE d3d11) | CPU (SwiftShader, peggiore dei casi) |
| --- | --- | --- |
| fps medi | ~234 (rAF non limitato in headless) | ~12 |
| Tempo al primo fotogramma | ~1,6 s | ~2,1-2,9 s |
| Draw call per frame | 302 | 302 |
| Triangoli per frame | ~64,8 k | ~64,8 k |
| Programmi shader | 15 | 15 |

Peso trasferito (compresso) del 3D: `cave.glb` 202 KB + `tony-stark.glb` (Kai) 421 KB (GLB Draco: 512 KB e 947 KB su disco), decoder Draco WASM 62 KB + wrapper 12 KB, JS del chunk 3D (three + R3F + drei + scena) ~610 KB. Il chunk si carica solo con la vista 3D (`dynamic`, senza SSR); sul telefono e in 2D non si scarica niente di tutto questo (render di fallback: AVIF 55-65 KB, WebP 100-115 KB).

Cosa tiene bassi i costi
- Zero luci dinamiche: il toon a due toni è calcolato nello shader (luce di chiave fissa), niente `pointLight` per postazione (prima: 19).
- Le mesh statiche della Caverna sono unite per materiale (`mergeStatic`): da ~558 a ~300 draw call; schermi, neon e FX per postazione restano separati perché l'app li anima.
- Anelli di selezione e aree cliccabili non si disegnano (`visible=false`; il raycast funziona lo stesso).
- Texture degli schermi: una canvas per schermo, ridisegnata a 8 Hz solo per le postazioni al lavoro e a 1 Hz per parete KPI e consolle.
- `dpr` limitato a 1,5; `PerformanceMonitor` passa al 2D se il 3D scende sotto soglia (3 oscillazioni).
- Resta da fare se serve su hardware debole: unire i segnaposto, LOD per i personaggi lontani.
