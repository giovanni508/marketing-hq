# Inventario skill e plugin → uso in HQ Lab

Fonte: `~/.claude/skills` (262 cartelle), più le skill dei plugin installati (superpowers, impeccable, frontend-design, ui-ux-pro-max, design-motion-principles, logo-design, dataviz, muapi-generazione-controllata, anthropic-skills, shopify-plugin, reframe, bettercallclaude). Inventario fatto il 2026-12-18.

## Processo di sviluppo

| Skill | Cosa fa | Dove la uso |
|---|---|---|
| superpowers:brainstorming / writing-plans | Progetta e pianifica prima di scrivere codice | Architetto, Step 2 |
| superpowers:dispatching-parallel-agents / subagent-driven-development | Coordina subagent in parallelo | Sessione principale |
| superpowers:using-git-worktrees | Un worktree per branch | Lancio dei subagent |
| superpowers:test-driven-development | Test prima del codice | Backend, Step 3–5 |
| superpowers:systematic-debugging | Metodo per i bug | QA, backend |
| superpowers:verification-before-completion | Verifica prima di dichiarare finito | Tutti, fine step |
| superpowers:requesting-code-review / code-review | Revisione prima del merge | Revisore |
| supabase, supabase-postgres-best-practices | Postgres, RLS, Auth, Realtime | Architetto, backend (Step 2–5) |
| playwright-cli, qa-review, design-qa-checklist, test-scenario | Test nel browser, checklist QA | QA, Step 7 e 9 |
| documentation-template, naming-convention, version-control-strategy | Documenti, convenzioni, branch | Documentazione |
| claude-api | Modelli e parametri Claude | Runner (scelta modello per fase) |

## UI della Caverna (Step 7)

| Skill | Cosa fa | Dove la uso |
|---|---|---|
| impeccable (+ agenti impeccable-*) | Design, audit e rifinitura di ogni schermata | Ogni schermata, audit finale |
| frontend-design, design-taste-frontend, high-end-visual-design, gpt-taste, stitch-design-taste | Direzione estetica non generica | Tema Caverna |
| ui-ux-pro-max | Palette, font, pattern UX | Design system `packages/ui` |
| manga-style, comic-book-style, neon-retrofuturism, sci-fi-punk-worlds | Linguaggio manga, HUD, neon | Contorni a inchiostro, retini, balloon |
| design-token, color-system, typography-scale, spacing-system, layout-grid, theming-system, dark-mode-design | Design token | `packages/ui` |
| motion-design, motion-system, design-motion-principles, animation-principles, micro-interaction-spec | Motion e micro-interazioni | Framer Motion, linee cinetiche |
| responsive-design, mobile-native | Telefono e responsive | Fallback 2D, larghezza telefono |
| loading-states, error-handling-ux, feedback-patterns, form-design, navigation-patterns, information-architecture | Stati, errori, form, navigazione | Approvazioni, Clienti, Connessioni |
| accessibility-audit, visual-hierarchy, critique-* | Audit di accessibilità e gerarchia | Audit finale di ogni schermata |
| dataviz, data-visualization | Grafici e KPI | Parete schermi, Costi |
| thinking-orbs | Indicatori di caricamento | Stato "al lavoro" degli agenti |
| ux-writing, localization-design | Testi dell'interfaccia in italiano | Tutte le schermate |
| img2threejs, game-developer | Three.js / React Three Fiber | Caverna 3D nel web |

## 3D in Blender (Step 8), per area

| Area | Skill | Uso |
|---|---|---|
| Regia della pipeline | blender-director | Piano del personaggio e della Caverna |
| Stile | chibi-style, anime-style, manga-style, stylized-style, character-archetypes | Proporzioni chibi, occhi e capelli manga |
| Modellazione | blender-3d-modeling, blender-modeler, character-artist, procedural-modeling, hard-surface, prop-artist, sculpting, geometry-nodes | Base umanoide, accessori, oggetto di ruolo |
| Retopologia e UV | retopology, uv-workflow | Topologia pulita per le deformazioni |
| Rigging | rigging | Armatura comune, pesi, controlli del viso |
| Animazione | animation, animation-principles | idle, working, talking, waiting, celebrate, error |
| Shading toon | materials, lookdev, texture-workflow | Shader to RGB + Color Ramp, ombre a gradini |
| Contorni | rendering (Line Art / Freestyle), materials (inverted hull) | Inchiostro nei render e in realtime |
| Illuminazione | lighting, camera-cinematography | Luci anime, neon degli agenti |
| Ambiente | environment-artist, archviz, scene-assembly, set-dressing, sci-fi-punk-worlds | La Caverna |
| Rendering | rendering, compositing | Eevee: model sheet, avatar, fallback 2D |
| Export e ottimizzazione | export-pipeline, asset-optimization, lod-pipeline, collision-proxy | GLB con Draco/meshopt, LOD |

## Agenti di HQ Lab (prompt e automazioni)

| Skill | Dove la uso |
|---|---|
| email-campaigns, email-html-mjml, react-email | Stephen Strange (design email per GHL) |
| content-strategy, competitive-analysis | Wanda Maximoff, Bruce Wayne |
| elevenlabs | Dinah Lance |
| muapi-generazione-controllata | Tony Stark: stima costi e conferma prima di generare |
| brandkit, logo-design | Lettura del brand del cliente |

## Non usate in Fase 1

Video e montaggio (remotion*, ffmpeg, moviepy, cut-video, video-editing…), generi di videogiochi (genre-*), stili horror e retrò (*-horror*, pixel-art, retro-*, psx-*), ricerca UX (interview-script, survey-design, diary-study-plan…), export verso motori di gioco (unity-export, unreal-export, godot-export), plugin legali svizzeri (bettercallclaude), Shopify, WordPress (novamira).
