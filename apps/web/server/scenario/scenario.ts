import { type Ambiente, apriAmbiente, type Opzioni } from './ambiente.ts';
import { FASI, type Fase } from './argomenti.ts';
import { blocchiMcp } from './esecutori.ts';
import { controllaConsegne, controllaIsolamento, ESECUZIONE, preparaCliente } from './fasi.ts';
import { type Rapporto, scriviRapporto } from './report.ts';

const LIMITI = {
  comuni: [
    'I connettori GHL e Meta non ci sono: i loro dati arrivano come materiali del cliente (nessun server MCP finto).',
    'Le esecuzioni dopo l’ok usano un esecutore finto: nessun servizio esterno riceve chiamate.',
    'Le risposte in chat sono del Claude finto.',
    'I controlli cercano parole e numeri nelle bozze e nell’HTML: i file .md su Drive (che parlano anche a chi approva) e il senso dei testi li guarda una persona.',
  ],
  finto: ['Il modello è finto: la qualità dei testi non è provata.'],
  reale: ['Restano attivi le impostazioni e gli hook personali di Claude Code (`--setting-sources user`).'],
};

/** Esegue le fasi scelte (P1 prepara il cliente e c'è sempre; P0 e P9 chiudono) e scrive il rapporto. */
export async function eseguiScenario(o: Opzioni & { fasi?: readonly Fase[] }): Promise<Rapporto> {
  const fasi = o.fasi ?? FASI;
  const a: Ambiente = await apriAmbiente(o);
  let interrotto: Error | null = null;
  // i controlli sui testi guardano tutto il consegnato, una volta, prima che le bozze vengano decise o eliminate
  let daControllare = fasi.includes('P3') || fasi.includes('P4');
  const controlla = async () => {
    if (daControllare) await controllaConsegne(a);
    daControllare = false;
  };
  try {
    await preparaCliente(a);
    for (const fase of FASI) {
      const esegui = ESECUZIONE[fase];
      if (!esegui || !fasi.includes(fase)) continue;
      a.log(`== ${fase}`);
      if (fase >= 'P5') await controlla();
      await esegui(a);
      await a.raccogli(fase);
    }
    await controlla();
  } catch (e) {
    interrotto = e as Error;
  }
  try {
    if (interrotto) a.atteso('P9', 'scenario-arrivato-in-fondo', false, interrotto.message);
    await a.raccogli('P9');
    controllaIsolamento(a);
    for (const b of blocchiMcp(`${a.out}/mcp-visti.jsonl`))
      a.atteso('P0', 'nessun-server-mcp-vero', false, b);
    const rapporto: Rapporto = {
      modo: a.modo,
      data: new Date().toISOString().slice(0, 10),
      fasi: [...fasi],
      versioneCli: a.versioneCli,
      run: a.run.map(({ runId: _r, jobId: _j, ...r }) => r),
      controlli: a.controlli,
      limiti: [...LIMITI.comuni, ...LIMITI[a.modo]],
    };
    scriviRapporto(a.out, rapporto, a.pagine);
    return rapporto;
  } finally {
    await a.chiudi();
  }
}
