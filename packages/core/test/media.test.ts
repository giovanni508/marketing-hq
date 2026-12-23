import { describe, expect, it } from 'vitest';
import {
  type DriveFileEntry,
  driveIdFromUrl,
  driveLinkOf,
  drivePath,
  findClientFile,
  type GenerateMediaInput,
  generateMedia,
  type HqStore,
  MEDIA_MODELS,
  type MediaItem,
  type MediaItemResult,
  type MediaOutcome,
  mediaCount,
  mediaPlanOf,
  mediaPriceList,
  mediaResendAllowed,
  mediaResultsOf,
  mediaStillToDo,
  mediaVerdict,
  nearestRatio,
  readMediaPlan,
} from '../src/index.ts';

/** Immagini e video generati dopo l'ok a una spesa (decisione 554): cosa si genera, cosa non si paga due volte. */

const statiche = (over: Record<string, unknown> = {}) => ({
  idVarianti: ['V1', 'V2'],
  formati: ['1080x1350', '1080x1920'],
  immagini: 4,
  servizio: 'muapi',
  modello: 'nano-banana-2',
  generazioni: ['V1', 'V2'].flatMap((variante) =>
    ['1080x1350', '1080x1920'].map((formato) => ({
      variante,
      formato,
      prompt: `Sala pesi al mattino, ${variante}`,
    })),
  ),
  ...over,
});
const issues = (over: Record<string, unknown>) =>
  readMediaPlan('creativita-statiche', statiche(over))?.issues ?? [];

describe('modelli e prezzi per chi prepara una spesa (decisione 576)', () => {
  const pricer = (q: { model: string; durationSeconds?: number }) => ({
    eur: q.model === 'seedream-5.0' ? null : 0.0855 * ((q.durationSeconds ?? 5) / 5),
    unverified: true,
  });

  it('immagini: prezzo arrotondato per eccesso, da dove parte il modello, formati', () => {
    const list = mediaPriceList(['visual-e-caption', 'piano-editoriale'], pricer) ?? '';
    expect(list).toContain("- `nano-banana-2`: 0,09 € l'una; dal solo testo; formati 1:1, 2:3");
    expect(list).toContain("- `nano-banana-2-edit`: 0,09 € l'una; parte da una foto del cliente");
    expect(list).not.toContain('Video:');
  });

  it('un modello senza prezzo non si propone', () => {
    expect(mediaPriceList(['visual-e-caption'], pricer)).not.toContain('seedream-5.0');
  });

  it('video: un prezzo per ogni durata ammessa', () => {
    const list = mediaPriceList(['produzione-reel'], pricer) ?? '';
    expect(list).toContain(
      '- `wan2.2-text-to-video`: 0,09 € per 5 secondi, 0,14 € per 8 secondi; dal solo testo',
    );
    expect(list).not.toContain('Immagini:');
  });

  it('niente elenco per chi non genera', () => {
    expect(mediaPriceList(['bozza-risposta-dm'], pricer)).toBeNull();
  });
});

describe('piano delle generazioni', () => {
  it('una voce per variante e formato, con il modello della bozza', () => {
    const plan = mediaPlanOf('creativita-statiche', statiche());
    expect(plan?.items.map((i) => i.id)).toEqual([
      'V1_1080x1350',
      'V1_1080x1920',
      'V2_1080x1350',
      'V2_1080x1920',
    ]);
    expect(plan?.items[0]).toMatchObject({
      label: 'V1, 1080×1350',
      kind: 'image',
      model: 'nano-banana-2',
      size: { width: 1080, height: 1350 },
      startImage: null,
    });
    expect(mediaCount(plan?.items ?? [])).toBe('4 immagini');
  });

  it('manca un’immagine, una è doppia o fuori elenco: lo dice, e non si genera', () => {
    const g = statiche().generazioni;
    expect(issues({ generazioni: g.slice(1) })).toEqual([
      'in "generazioni" manca il prompt di: V1 1080x1350',
    ]);
    expect(issues({ generazioni: [...g, g[0]] })).toEqual(['generazione 5: V1 1080x1350 è ripetuta']);
    expect(issues({ generazioni: [...g, { ...g[0], variante: 'V9' }] })).toEqual([
      'generazione 5: V9 1080x1350 non è tra idVarianti × formati',
    ]);
    expect(issues({ generazioni: undefined })[0]).toMatch(/manca il prompt di: V1 1080x1350, V1 1080x1920/);
    expect(mediaPlanOf('creativita-statiche', statiche({ generazioni: g.slice(1) }))).toBeNull();
  });

  it('modelli: solo quelli che HQ sa usare, con o senza foto di partenza', () => {
    const g = statiche().generazioni;
    expect(issues({ modello: 'migliore disponibile' })[0]).toMatch(
      /V1, 1080×1350: HQ non sa generare immagini con il modello "migliore disponibile". Usa uno di questi: nano-banana-2, /,
    );
    expect(issues({ modello: 'wan2.2-text-to-video' })).toHaveLength(4);
    const foto = { ...g[0], modello: 'nano-banana-2-edit' };
    expect(issues({ generazioni: [foto, ...g.slice(1)] })[0]).toMatch(/serve immagine_di_partenza/);
    const conFoto = { ...foto, immagine_di_partenza: 'drive://01_Materiali cliente/foto/sala.jpg' };
    expect(issues({ generazioni: [conFoto, ...g.slice(1)] })).toEqual([]);
    expect(issues({ generazioni: [{ ...conFoto, modello: 'nano-banana-2' }, ...g.slice(1)] })[0]).toMatch(
      /non accetta un'immagine di partenza/,
    );
  });

  it('video: una voce per clip, con durata ammessa dal modello', () => {
    const clip = (over: Record<string, unknown> = {}) => ({
      scene: [2, 3],
      modello: 'kling-v2.1-master-t2v',
      prompt: 'Evening gym',
      durata_secondi: 10,
      ...over,
    });
    const read = (...generazioni: unknown[]) =>
      readMediaPlan('script-video-ads', { servizio: 'muapi', formato: '1080x1920', generazioni });
    expect(read(clip())).toMatchObject({
      issues: [],
      plan: { items: [{ id: 'clip-1', label: 'clip 1 (scene 2, 3)', kind: 'video', seconds: 10 }] },
    });
    expect(read(clip({ durata_secondi: 7 }))?.issues[0]).toMatch(/dura 5 o 10 secondi, non 7/);
    expect(read(clip({ modello: 'kling-v2.1-pro-i2v' }))?.issues[0]).toMatch(/parte da un'immagine/);
    expect(read()?.issues).toEqual(['nessuna generazione da fare']);
  });

  it('altre azioni o un altro servizio non sono affar suo', () => {
    expect(readMediaPlan('pacchetto-annunci', statiche())).toBeNull();
    expect(readMediaPlan('creativita-statiche', statiche({ servizio: 'higgsfield' }))).toBeNull();
    expect(readMediaPlan('toString', statiche())).toBeNull();
  });

  it('ogni modello produce una richiesta valida con il rapporto più vicino al formato', () => {
    for (const [name, m] of Object.entries(MEDIA_MODELS)) {
      const size = { width: 1080, height: 1350 };
      const ratio = nearestRatio(m, size);
      if (m.ratios) expect(m.ratios, name).toContain(ratio);
      const body = m.body({ prompt: 'p', ratio, size, seconds: null, imageUrl: 'https://x.example/a.png' });
      expect(body.prompt, name).toBe('p');
      expect(JSON.stringify(body).includes('https://x.example/a.png'), name).toBe(
        m.startImage === 'required',
      );
    }
    const nano = MEDIA_MODELS['nano-banana-2'];
    if (!nano) throw new Error('modello assente');
    expect(nearestRatio(nano, { width: 1080, height: 1350 })).toBe('4:5');
    expect(nearestRatio(nano, { width: 1080, height: 1920 })).toBe('9:16');
    expect(nearestRatio(nano, { width: 1200, height: 628 })).toBe('16:9');
  });
});

describe('immagini del mese di social', () => {
  it('giorno e ora sono quelli italiani, anche se il piano li ha scritti in ora universale', () => {
    const label = (data_ora: string) =>
      mediaPlanOf('visual-e-caption', {
        socialPlanId: 'p1',
        servizio: 'muapi',
        contenuti: [
          {
            itemRef: 'u1',
            data_ora,
            visual: {
              fonte: 'generata',
              formato: '1080x1350',
              immagini: 1,
              modello: 'nano-banana-2',
              prompt: ['Una sala pesi la sera, persone viste di spalle, luce calda'],
            },
          },
        ],
      })?.items[0]?.label;
    expect(label('2027-01-03T17:00:00Z')).toContain('03/01 18:00');
    expect(label('2027-01-31T23:30:00Z')).toContain('01/02 00:30');
    expect(label('2027-01-03T18:00:00+01:00')).toContain('03/01 18:00');
  });

  it('su Drive il file ha il nome del giorno in cui esce, e due uscite alla stessa ora non si confondono', () => {
    const post = (itemRef: string, immagini: number) => ({
      itemRef,
      data_ora: '2027-01-03T18:00:00+01:00',
      visual: {
        fonte: 'generata',
        formato: '1080x1350',
        immagini,
        modello: 'nano-banana-2',
        prompt: Array.from({ length: immagini }, () => 'Una sala pesi la sera, luce calda'),
      },
    });
    const plan = mediaPlanOf('visual-e-caption', {
      socialPlanId: 'p1',
      servizio: 'muapi',
      contenuti: [post('u1', 1), post('u2', 2)],
    });
    expect(plan?.items.map((i) => i.name)).toEqual([
      'Post 03-01 18.00',
      'Post 03-01 18.00 u2 immagine 1',
      'Post 03-01 18.00 u2 immagine 2',
    ]);
  });
});

describe('file su Drive citati in una bozza', () => {
  const file = (id: string, logicalPath: string, name: string, over: Partial<DriveFileEntry> = {}) =>
    ({
      driveFileId: id,
      logicalPath,
      name,
      url: `https://drive.google.com/file/d/${id}/view`,
      modifiedAt: '2026-12-22T10:00:00.000Z',
      deletedAt: null,
      ...over,
    }) as unknown as DriveFileEntry;
  const store = (files: DriveFileEntry[]) =>
    ({ clients: { listDriveFiles: async () => files } }) as unknown as Pick<HqStore, 'clients'>;
  const find = async (ref: string, files: DriveFileEntry[]) =>
    (await findClientFile(store(files), 'c', ref))?.driveFileId ?? null;
  const sala = file('idSalaPesi01', '01_Materiali cliente/foto', 'Sala.jpg');

  it('per percorso, per link o per nome se è unico', async () => {
    expect(drivePath(sala)).toBe('drive://01_Materiali cliente/foto/Sala.jpg');
    expect(await find(drivePath(sala), [sala])).toBe('idSalaPesi01');
    expect(await find('drive://01_Materiali cliente/FOTO/sala.jpg', [sala])).toBe('idSalaPesi01');
    expect(await find(sala.url, [sala])).toBe('idSalaPesi01');
    expect(await find('https://drive.google.com/open?id=idSalaPesi01', [sala])).toBe('idSalaPesi01');
    // cartella sbagliata, nome giusto
    expect(await find('drive://foto/Sala.jpg', [sala])).toBe('idSalaPesi01');
    expect(driveIdFromUrl('https://evil.example/d/idSalaPesi01/view')).toBeNull();
  });

  it('mai un file che non è nell’indice del cliente, cancellato o ambiguo', async () => {
    expect(await find('https://drive.google.com/file/d/idDiUnAltro99/view', [sala])).toBeNull();
    expect(await find('drive://01_Materiali cliente/foto/Altra.jpg', [sala])).toBeNull();
    expect(await find('C:/Users/x/Sala.jpg', [sala])).toBeNull();
    expect(await find(drivePath(sala), [{ ...sala, deletedAt: '2026-12-22T11:00:00.000Z' }])).toBeNull();
    const twin = file('idGemella002', '02_Brand', 'Sala.jpg');
    expect(await find('drive://altrove/Sala.jpg', [sala, twin])).toBeNull();
    const newer = file('idNuova00003', '01_Materiali cliente/foto', 'Sala.jpg', {
      modifiedAt: '2026-12-23T10:00:00.000Z',
    });
    expect(await find(drivePath(sala), [sala, newer])).toBe('idNuova00003');
  });
});

describe('generare: ciò che è pagato non si ripaga', () => {
  const items = (mediaPlanOf('creativita-statiche', statiche())?.items ?? []) as MediaItem[];
  const png = new Uint8Array([1, 2, 3]);
  const ready = (requestId: string): MediaOutcome => ({
    state: 'ready',
    requestId,
    content: png,
    extension: 'png',
  });
  const run = async (
    answer: (item: MediaItem, requestId: string | null) => MediaOutcome | Error,
    over: Partial<GenerateMediaInput> = {},
  ) => {
    const seen = { sent: [] as string[], paid: [] as string[], saved: [] as string[] };
    const written: MediaItemResult[][] = [];
    const results = await generateMedia({
      draftId: 'bozza',
      items,
      previous: [],
      resend: false,
      signal: new AbortController().signal,
      concurrency: 1,
      generator: {
        generate: async ({ item, requestId }) => {
          seen.sent.push(item.id);
          const a = answer(item, requestId);
          if (a instanceof Error) throw a;
          return a;
        },
      },
      startImage: async () => ({ name: 'x.png', bytes: png }),
      checkpoint: async (now) => void written.push(now),
      save: async (item) => {
        seen.saved.push(item.id);
        return {
          fileId: `f-${item.id}`,
          name: `${item.id}.png`,
          url: `https://drive.example/${item.id}`,
          mimeType: 'image/png',
          logicalPath: '03_Marketing/Ads Meta',
        };
      },
      paid: async (item) => void seen.paid.push(item.id),
      ...over,
    });
    return { results, seen, written, verdict: mediaVerdict(items, results) };
  };
  const all = items.map((i) => i.id);

  it('tutte pronte: salvate, pagate una volta, con il percorso da usare dopo', async () => {
    const { results, seen, verdict } = await run((i) => ready(`r-${i.id}`));
    expect(seen).toEqual({ sent: all, paid: all, saved: all });
    expect(verdict).toEqual({ ok: true, unverified: null, summary: '4 immagini pronte su Drive' });
    expect(results[0]).toEqual({
      id: 'V1_1080x1350',
      etichetta: 'V1, 1080×1350',
      stato: 'salvata',
      richiesta: 'r-V1_1080x1350',
      file: {
        id: 'f-V1_1080x1350',
        nome: 'V1_1080x1350.png',
        url: 'https://drive.example/V1_1080x1350',
        percorso: 'drive://03_Marketing/Ads Meta/V1_1080x1350.png',
      },
      pagata: true,
      motivo: null,
    });
    expect(driveLinkOf(results[0]?.file as NonNullable<MediaItemResult['file']>)).toEqual({
      fileId: 'f-V1_1080x1350',
      name: 'V1_1080x1350.png',
      url: 'https://drive.example/V1_1080x1350',
      mimeType: 'image/png',
      logicalPath: '03_Marketing/Ads Meta',
    });
  });

  it('il secondo tentativo riprende solo ciò che manca, senza ripagare una richiesta già accettata', async () => {
    const first = await run((i) =>
      i.id === 'V1_1080x1920'
        ? { state: 'failed', reason: 'tempo scaduto', requestId: 'r-lenta' }
        : i.id === 'V2_1080x1920'
          ? { state: 'failed', reason: 'prompt rifiutato', requestId: null }
          : ready(`r-${i.id}`),
    );
    expect(first.seen.paid).toEqual(['V1_1080x1350', 'V1_1080x1920', 'V2_1080x1350']);
    expect(first.verdict).toEqual({
      ok: false,
      unverified: null,
      summary:
        '2 di 4 immagini su Drive. Non riuscite: V1, 1080×1920 (tempo scaduto); V2, 1080×1920 (prompt rifiutato)',
    });
    const asked: Array<[string, string | null]> = [];
    const previous = mediaResultsOf(JSON.parse(JSON.stringify({ generazioni: first.results })));
    const second = await run(
      (i, requestId) => {
        asked.push([i.id, requestId]);
        return ready(requestId ?? 'r-nuova');
      },
      { previous },
    );
    expect(asked).toEqual([
      ['V1_1080x1920', 'r-lenta'],
      ['V2_1080x1920', null],
    ]);
    expect(second.seen.paid).toEqual(['V2_1080x1920']);
    expect(second.verdict.ok).toBe(true);
    expect(second.results.map((r) => r.id)).toEqual(all);
  });

  it('un invio di cui non si sa l’esito non si dà per fallito: da verificare', async () => {
    const { results, seen, verdict } = await run((i) =>
      i.id === 'V1_1080x1350'
        ? { state: 'uncertain', reason: 'la rete è caduta durante l’invio' }
        : i.id === 'V1_1080x1920'
          ? new Error('errore imprevisto')
          : ready('r'),
    );
    expect(results.slice(0, 2).map((r) => r.stato)).toEqual(['da-verificare', 'da-verificare']);
    expect(seen.paid).toEqual(['V2_1080x1350', 'V2_1080x1920']);
    expect(verdict.ok).toBe(false);
    expect(verdict.unverified).toMatch(/Controlla nella cronologia di MuAPI se sono state generate$/);
    expect(verdict.summary).toMatch(/^2 di 4 immagini su Drive\. Da verificare: /);
  });

  it('credito finito: le altre non si inviano', async () => {
    const { results, seen } = await run(() => ({
      state: 'failed',
      reason: 'credito MuAPI finito',
      requestId: null,
      stop: true,
    }));
    expect(seen.sent).toEqual(['V1_1080x1350']);
    expect(seen.paid).toEqual([]);
    expect(results.map((r) => r.motivo)).toEqual([
      'credito MuAPI finito',
      ...Array(3).fill('non inviata: credito MuAPI finito'),
    ]);
  });

  it('Stop: ciò che non è partito resta da fare e non si paga', async () => {
    const stop = new AbortController();
    const { results, seen } = await run(
      (i) => {
        stop.abort();
        return ready(`r-${i.id}`);
      },
      { signal: stop.signal },
    );
    expect(seen.sent).toEqual(['V1_1080x1350']);
    expect(results.map((r) => r.stato)).toEqual(['salvata', ...Array(3).fill('non-riuscita')]);
  });

  it('Drive non risponde: due prove, poi resta pagata e riprendibile', async () => {
    let tries = 0;
    const { results, seen } = await run((i) => ready(`r-${i.id}`), {
      save: async () => {
        tries++;
        throw new Error('Drive non risponde');
      },
    });
    expect(tries).toBe(8);
    expect(seen.paid).toEqual(all);
    expect(results[0]).toMatchObject({
      stato: 'non-riuscita',
      pagata: true,
      richiesta: 'r-V1_1080x1350',
      motivo: 'generata, ma non salvata su Drive: Drive non risponde',
    });
  });

  it('foto di partenza che non si legge: la voce non parte', async () => {
    const [one] = items;
    const { results, seen } = await run(() => ready('r'), {
      items: [{ ...(one as MediaItem), startImage: 'drive://foto/x.jpg' }],
      startImage: async () => {
        throw new Error('non è tra i file di questo cliente');
      },
    });
    expect(seen.sent).toEqual([]);
    expect(results[0]?.motivo).toBe('immagine di partenza non leggibile: non è tra i file di questo cliente');
  });

  /** Un servizio vero: segna l'invio, prende il numero, e a un certo punto il computer si spegne. */
  const real = (
    dieAt: string | null,
    step: 'prima' | 'dopo',
    sent: string[],
  ): GenerateMediaInput['generator'] => ({
    generate: async (r) => {
      if (r.requestId && !r.resend) return ready(r.requestId);
      await r.sending();
      sent.push(r.item.id);
      if (r.item.id === dieAt && step === 'prima') throw new Error('spento');
      await r.accepted(`r-${r.item.id}`);
      if (r.item.id === dieAt) throw new Error('spento');
      return ready(`r-${r.item.id}`);
    },
  });
  /** Ciò che resta sulla bozza se il computer si spegne al passo `at`. */
  const left = async (dieAt: string, step: 'prima' | 'dopo') => {
    const sent: string[] = [];
    const { written } = await run(() => ready('mai'), { generator: real(dieAt, step, sent) });
    const at = written.findIndex((w) =>
      w.some(
        (r) => r.id === dieAt && (step === 'prima' ? r.stato === 'da-verificare' : r.richiesta !== null),
      ),
    );
    return JSON.parse(JSON.stringify({ generazioni: written[at], inCorso: true }));
  };

  it('spento dopo l’invio: sulla bozza ci sono i numeri, un altro computer riprende e paga solo il resto', async () => {
    const bozza = await left('V1_1080x1920', 'dopo');
    const previous = mediaResultsOf(bozza);
    expect(previous.map((r) => [r.stato, r.richiesta, r.pagata])).toEqual([
      ['salvata', 'r-V1_1080x1350', true],
      ['non-riuscita', 'r-V1_1080x1920', false],
      ['non-riuscita', null, false],
      ['non-riuscita', null, false],
    ]);
    const sent: string[] = [];
    const again = await run(() => ready('mai'), { previous, generator: real(null, 'dopo', sent) });
    expect(sent).toEqual(['V2_1080x1350', 'V2_1080x1920']);
    // quella già inviata non si rimanda, ma la sua spesa non era ancora nei costi
    expect(again.seen.paid).toEqual(['V1_1080x1920', 'V2_1080x1350', 'V2_1080x1920']);
    expect(again.verdict.ok).toBe(true);
  });

  it('spento durante l’invio: solo quella è incerta, e il Capo decide solo su quella', async () => {
    const bozza = await left('V1_1080x1920', 'prima');
    const previous = mediaResultsOf(bozza);
    expect(previous.map((r) => r.stato)).toEqual([
      'salvata',
      'da-verificare',
      'non-riuscita',
      'non-riuscita',
    ]);
    // senza la sua parola non si rimanda
    const sent: string[] = [];
    const alone = await run(() => ready('mai'), { previous, generator: real(null, 'dopo', sent) });
    expect(sent).toEqual(['V2_1080x1350', 'V2_1080x1920']);
    expect(alone.verdict.unverified).toMatch(/V1, 1080×1920/);

    // «non c'è»: si rifà quella e il resto
    const no = { conferma: { esito: 'not_executed' }, esitoPrecedente: bozza };
    sent.length = 0;
    await run(() => ready('mai'), {
      previous: mediaResultsOf(no),
      resend: mediaResendAllowed(no),
      generator: real(null, 'dopo', sent),
    });
    expect(sent).toEqual(['V1_1080x1920', 'V2_1080x1350', 'V2_1080x1920']);

    // «c'è»: si fa solo il resto
    const yes = { conferma: { esito: 'partial' }, esitoPrecedente: bozza };
    const seen = mediaResultsOf(yes);
    expect(seen[1]).toMatchObject({ stato: 'salvata', pagata: true, file: null });
    expect(mediaStillToDo(seen).map((r) => r.id)).toEqual(['V2_1080x1350', 'V2_1080x1920']);
    sent.length = 0;
    const done = await run(() => ready('mai'), {
      previous: seen,
      resend: mediaResendAllowed(yes),
      generator: real(null, 'dopo', sent),
    });
    expect(sent).toEqual(['V2_1080x1350', 'V2_1080x1920']);
    expect(done.verdict).toMatchObject({
      ok: true,
      summary: '3 di 4 immagini su Drive, il resto è su MuAPI',
    });
  });

  it('la bozza non si può scrivere: nessun invio parte', async () => {
    const sent: string[] = [];
    const { results, seen } = await run(() => ready('mai'), {
      checkpoint: async () => {
        throw new Error('presa in carico persa');
      },
      generator: {
        generate: async (r) => {
          try {
            await r.sending();
          } catch {
            return { state: 'failed', reason: 'HQ non risponde', requestId: null, stop: true };
          }
          sent.push(r.item.id);
          return ready('r');
        },
      },
    });
    expect(sent).toEqual([]);
    expect(seen.paid).toEqual([]);
    expect(results.every((r) => r.stato === 'non-riuscita')).toBe(true);
  });

  it('non riuscita ma addebitata: entra nei costi, e la prossima è una spesa nuova', async () => {
    const first = await run((i) =>
      i.id === 'V1_1080x1350'
        ? { state: 'failed', reason: 'contenuto rifiutato', requestId: null, charged: true }
        : ready('r'),
    );
    expect(first.seen.paid).toEqual(all);
    expect(first.results[0]).toMatchObject({ richiesta: null, pagata: false });
    const second = await run(() => ready('r-2'), { previous: first.results });
    expect(second.seen.paid).toEqual(['V1_1080x1350']);
  });

  it('l’esito precedente si ritrova anche dentro la conferma del Capo o un rifiuto', () => {
    const generazioni = [{ id: 'V1', stato: 'salvata', richiesta: 'r', pagata: true }];
    expect(mediaResultsOf({ esitoPrecedente: { generazioni } })).toHaveLength(1);
    expect(
      mediaResultsOf({ nonPartita: true, esitoPrecedente: { esitoPrecedente: { generazioni } } }),
    ).toEqual([
      { id: 'V1', etichetta: 'V1', stato: 'salvata', richiesta: 'r', file: null, pagata: true, motivo: null },
    ]);
    expect(mediaResultsOf({ generazioni: [{ id: 'V1', stato: 'inventato' }, 'x', null] })).toEqual([]);
    expect(mediaResultsOf(null)).toEqual([]);
    expect(mediaResendAllowed({ conferma: { esito: 'not_executed' } })).toBe(true);
    expect(mediaResendAllowed({ conferma: { esito: 'executed' } })).toBe(false);
    expect(mediaResendAllowed({ generazioni })).toBe(false);
    // un tentativo che non è nemmeno partito non cancella la parola del Capo
    const no = { conferma: { esito: 'not_executed' }, esitoPrecedente: { generazioni } };
    expect(mediaResendAllowed({ nonPartita: true, esitoPrecedente: no })).toBe(true);
  });
});

describe('scene di un reel', () => {
  const reel = (scene: object[], generazioni: object[] = []) =>
    readMediaPlan('produzione-reel', {
      servizio: 'muapi',
      itemRef: 'item_03',
      data_pubblicazione: '2027-02-19T18:30:00+01:00',
      formato: '1080x1920',
      scene: scene.map((s, i) => ({ numero: i + 1, durata_secondi: 3, ...s })),
      generazioni,
    });

  it('solo testo: niente file, niente clip, niente spesa (decisione 573)', () => {
    const r = reel([
      { fonte: 'testo', testo_a_schermo: 'Quanti siamo in sala?', colore_sfondo: '#1F3A5F' },
      { fonte: 'materiale-cliente', materiale_drive: 'drive://01_Materiali cliente/sala.jpg' },
    ]);
    expect(r?.issues).toEqual([]);
    expect(r?.plan.items).toEqual([]);
    expect(r?.plan.montage?.scenes.map((s) => [s.text, s.source])).toEqual([
      ['Quanti siamo in sala?', { background: '#1F3A5F' }],
      [null, { file: 'drive://01_Materiali cliente/sala.jpg' }],
    ]);
  });

  it('una scena di testo incompleta o con due fonti si corregge prima di approvarla', () => {
    const r = reel(
      [
        { fonte: 'testo', testo_a_schermo: 'Ciao' },
        {
          fonte: 'testo',
          testo_a_schermo: 'Ciao',
          colore_sfondo: '#1F3A5F',
          materiale_drive: 'drive://01_x/a.mp4',
        },
        { fonte: 'testo', testo_a_schermo: 'Ciao', colore_sfondo: '#1F3A5F' },
      ],
      [{ scena: 3, modello: 'wan2.2-text-to-video', prompt: 'Una borraccia', durata_secondi: 5 }],
    );
    expect(r?.issues).toEqual([
      'la scena 1 è di solo testo: servono testo_a_schermo e colore_sfondo',
      'la scena 2 è di solo testo ma indica anche un file',
      'la scena 3 è di solo testo ma ha anche una generazione',
    ]);
  });
});
