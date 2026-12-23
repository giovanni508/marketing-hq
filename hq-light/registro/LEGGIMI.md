# Registro

Un file al giorno: `AAAA-MM-GG.md`. Ogni riga dice chi ha fatto cosa e quando:

`- 10:32 · Kai · palestra-roma · pacchetto annunci pronto · bozza bozze/2026-12-21-kai-palestra-roma-annunci.md`

Si aggiunge in fondo, non si cancella niente. L'ordine è sempre questo: ora, nome dell'agente, cliente, cosa. Da qui
escono la «cronologia» e il «risparmio» del mese: se manca il nome, quel lavoro non si conta.

## Post di Facebook e Instagram

`post-social.md` si scrive da solo (`.claude/hooks/post-social.mjs`): una riga per ogni post programmato, con la data,
l'id in GoHighLevel e com'è andata. `post-social.jsonl` è la stessa storia, passo per passo: la guardia la legge per non
programmare un post due volte. Non si modificano e non si cancellano.

## Ricerche sul web

`ricerche-AAAA-MM-GG.md` si scrive da solo (`.claude/hooks/ricerche.mjs`): una riga per ogni pagina che un agente apre
o trova, e una riga quando quelle pagine finiscono in una bozza.

`- 10:33 · Teo · WebFetch · https://palestra-vicina.example/prezzi`
`- 10:41 · Teo · bozza · bozze/2026-12-22-teo-palestra-roma-concorrenti.md`

Serve a ritrovare da dove viene un fatto. Lo usa anche la guardia: rifiuta una bozza che nasce da pagine web e non ne
cita nessuna in "## Fonti". Non si modifica a mano.
