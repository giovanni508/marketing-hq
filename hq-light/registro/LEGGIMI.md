# Registro

Un file al giorno: `AAAA-MM-GG.md`. Ogni riga dice chi ha fatto cosa e quando:

`- 10:32 · Kai · palestra-roma · pacchetto annunci pronto · bozza bozze/2026-12-21-kai-palestra-roma-annunci.md`

Si aggiunge in fondo, non si cancella niente.

## Ricerche sul web

`ricerche-AAAA-MM-GG.md` si scrive da solo (`.claude/hooks/ricerche.mjs`): una riga per ogni pagina che un agente apre
o trova, e una riga quando quelle pagine finiscono in una bozza.

`- 10:33 · Teo · WebFetch · https://palestra-vicina.example/prezzi`
`- 10:41 · Teo · bozza · bozze/2026-12-22-teo-palestra-roma-concorrenti.md`

Serve a ritrovare da dove viene un fatto. Lo usa anche la guardia: rifiuta una bozza che nasce da pagine web e non ne
cita nessuna in "## Fonti". Non si modifica a mano.
