import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DatiGuardia } from '../../scripts/hq-light/guardia.ts';

/**
 * I post di Facebook e Instagram nella light (decisione 570), sui file generati: la guardia scrive la chiamata leggendo la
 * bozza approvata, il giornale impedisce il doppio post, il comando della Regia scarica i file.
 */
const LIGHT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'hq-light');
const HOOK = join(LIGHT, '.claude', 'hooks');
const LOCATION = 'LocDemoPalestra00001';
const FB = '65a1b2c3d4e5f6a7b8c9d0e1_LocDemoPalestra00001_1122334455';
const IG = '65a1b2c3d4e5f6a7b8c9d0e2_LocDemoPalestra00001_9988776655';
const UTENTE = 'UtenteDemoGhl0000001';
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('foto finta')]);
const PNG = Buffer.concat([Buffer.from([0x89]), Buffer.from('PNG\r\n finta')]);
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypmp42 finto')]);
const POST = '2027-01-03-sole-palestra-post.md';
const STRUMENTI = 'ghl/execute_operation:upload-media-content, ghl/execute_operation:create-post';

type Uscita = {
  hookSpecificOutput: {
    permissionDecision: 'allow' | 'deny';
    permissionDecisionReason: string;
    updatedInput?: {
      operationId: string;
      locationId: string;
      idempotencyKey: string;
      params: { body: Record<string, unknown> };
    };
  };
} | null;
interface Modulo {
  leggiPost(t: string): Record<string, unknown> | string;
  istante(t: string): string | null;
  idScheda(t: string, campo: string): string | null;
  dopoChiamata(evento: object, cartella: string, adesso?: Date): string | null;
}
let guardia: {
  decidi(evento: unknown, dati?: unknown, ambiente?: object): Uscita;
  AMBIENTE: object;
  DATI: DatiGuardia;
};
let modulo: Modulo;
let scarica: {
  scarica(
    cartella: string,
    bozza: string,
    o?: { prendi?: unknown; adesso?: Date },
  ): Promise<Array<{ voce: string; file: string | null; nota: string }> | string>;
  pubblico(u: string): URL | null;
};
let cartella = '';
const temporanee: string[] = [];
const progetto = process.env.CLAUDE_PROJECT_DIR;

beforeAll(async () => {
  delete process.env.CLAUDE_PROJECT_DIR;
  guardia = await import(pathToFileURL(join(HOOK, 'guardia.mjs')).href);
  modulo = await import(pathToFileURL(join(HOOK, 'post-social.mjs')).href);
  scarica = await import(pathToFileURL(join(LIGHT, 'scarica.mjs')).href);
});
beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2027-01-03T09:00:00Z'), toFake: ['Date'] });
  cartella = mkdtempSync(join(tmpdir(), 'hq-post-'));
  temporanee.push(cartella);
  for (const d of ['bozze', 'clienti/palestra/consegne/2027-01', 'clienti/altro/consegne', 'registro'])
    mkdirSync(join(cartella, d), { recursive: true });
  writeFileSync(join(cartella, 'clienti/palestra/scheda.md'), scheda());
  for (const [n, b] of [
    ['a.jpg', JPG],
    ['b.png', PNG],
    ['c.mp4', MP4],
  ] as const)
    writeFileSync(join(cartella, 'clienti/palestra/consegne/2027-01', n), b);
});
afterAll(() => {
  vi.useRealTimers();
  if (progetto !== undefined) process.env.CLAUDE_PROJECT_DIR = progetto;
  for (const d of temporanee) rmSync(d, { recursive: true, force: true });
});

const campi = () => guardia.DATI.ghl.pianificatore.campi;
const scheda = (cambia: Record<string, string> = {}) =>
  [
    '# Scheda cliente: Palestra',
    `- ${campi().location}: Palestra Demo (${LOCATION})`,
    `- ${campi().facebook}: ${cambia.facebook ?? `Palestra Demo (${FB})`}`,
    `- ${campi().instagram}: ${cambia.instagram ?? IG}`,
    `- ${campi().utente}: ${cambia.utente ?? `Utente Demo (${UTENTE})`}`,
  ].join('\n');

const TESTO = 'La sala pesi alle 21:30 è tutta tua.\nAperti fino alle 22.\n\n#palestra';
interface Parti {
  stato?: string;
  intestazione?: string;
  canali?: string;
  formato?: string;
  data?: string;
  file?: string[];
  testo?: string | null;
  dopo?: string;
}
const F = 'clienti/palestra/consegne/2027-01/';
const testoBozza = (p: Parti = {}) => {
  const fence = '```';
  const testo = p.testo === undefined ? TESTO : p.testo;
  return [
    '---',
    `stato: ${p.stato ?? 'approvata'}`,
    'agente: Sole',
    'cliente: palestra',
    'azione: pubblica-post',
    `strumenti: ${STRUMENTI}`,
    'approvata_da: Capo',
    'eseguita_il:',
    ...(p.intestazione ? [p.intestazione] : []),
    '---',
    '',
    '# Post del 5 gennaio',
    '',
    '## Post',
    `- Canali: ${p.canali ?? 'Facebook, Instagram'}`,
    `- Formato: ${p.formato ?? 'post'}`,
    `- Data e ora: ${p.data ?? '2027-01-05 18:00'}`,
    ...(p.file ?? [`${F}a.jpg`]).map((f) => `- File: ${f}`),
    '',
    ...(testo === null ? [] : [`${fence}text`, testo, fence, '']),
    '## Perché',
    'Dal piano di gennaio.',
    p.dopo ?? '',
  ].join('\n');
};
const metti = (p: Parti = {}, nome = POST) => writeFileSync(join(cartella, 'bozze', nome), testoBozza(p));

let n = 0;
const chiama = (operationId: string, params: unknown, agente: string | null = 'sole', id = `tu_${++n}`) => {
  const h = guardia.decidi(
    {
      tool_name: 'mcp__claude_ai_GHL__execute_operation',
      tool_input: { operationId, params },
      tool_use_id: id,
      agent_type: agente ?? undefined,
      cwd: cartella,
    },
    guardia.DATI,
    { ...guardia.AMBIENTE, riduce: () => true },
  )?.hookSpecificOutput;
  if (!h) throw new Error('nessuna decisione');
  return {
    ...h,
    id,
    si: h.permissionDecision === 'allow',
    no: h.permissionDecision === 'deny' ? h.permissionDecisionReason : null,
  };
};
const carica = (file?: string, bozza = POST) =>
  chiama('upload-media-content', { bozza, ...(file ? { file } : {}) });
const programma = (bozza = POST) => chiama('create-post', { bozza });
const risponde = (c: { id: string }, operationId: string, resto: object) =>
  modulo.dopoChiamata(
    { hook_event_name: 'PostToolUse', tool_use_id: c.id, tool_input: { operationId, params: {} }, ...resto },
    cartella,
  );
const testoMcp = (v: unknown) => [{ type: 'text', text: JSON.stringify(v) }];
const caricato = (file?: string, url = 'https://storage.example.com/a.jpg') => {
  const c = carica(file);
  expect(c.no).toBeNull();
  expect(risponde(c, 'upload-media-content', { tool_response: testoMcp({ fileId: 'f1', url }) })).toMatch(
    /è caricato/,
  );
  return c;
};
const elenco = () => readFileSync(join(cartella, 'registro/post-social.md'), 'utf8');

describe('leggere il post dalla bozza', () => {
  it('testo, file, canali e data come li vede il Capo', () => {
    expect(modulo.leggiPost(testoBozza({ canali: 'Facebook e Instagram' }))).toEqual({
      canali: ['facebook', 'instagram'],
      formato: 'post',
      data: '2027-01-05T17:00:00.000Z',
      testo: TESTO,
      file: [`${F}a.jpg`],
    });
  });

  it("l'ora è italiana, anche d'estate, e un'ora che non esiste si rifiuta", () => {
    expect(modulo.istante('2027-07-05 18:00')).toBe('2027-07-05T16:00:00.000Z');
    expect(modulo.istante('2027-01-05 18:00 (ora italiana)')).toBe('2027-01-05T17:00:00.000Z');
    // il 28 marzo 2027 le due e mezza non ci sono
    for (const x of ['2027-03-28 02:30', '2027-02-31 10:00', '5 gennaio 2027', '2027-01-05', ''])
      expect(modulo.istante(x), x).toBeNull();
  });

  it('una sezione ambigua non si legge', () => {
    const base = testoBozza();
    const casi: Array<[string, RegExp]> = [
      [base.replace('## Post', '## Altro'), /manca la sezione/],
      [base.replace('## Perché', '## Post'), /due sezioni/],
      [base.replace('- Formato: post', '- Formato: post\n- Formato: reel'), /Formato/],
      [base.replace('## Perché', '```text\nun altro testo\n```\n## Perché'), /due testi/],
      [base.replace('Facebook, Instagram', 'Facebook, TikTok'), /canali/],
      [base.replace('- Formato: post', '- Formato: video'), /formato/],
      [base.replace('2027-01-05 18:00', 'martedì alle 18'), /data e ora/],
    ];
    for (const [t, motivo] of casi) expect(modulo.leggiPost(t)).toMatch(motivo);
  });

  it("un post aggiunto nell'Esecuzione, dopo l'ok, non conta", () => {
    const t = testoBozza({ dopo: '## Esecuzione\n## Post\n- Canali: Facebook\n' });
    expect(modulo.leggiPost(t)).toMatchObject({ testo: TESTO });
    expect(modulo.leggiPost(t.replace('## Post\n- Canali: Facebook, Instagram', '## Altro\n- x: y'))).toMatch(
      /manca/,
    );
  });

  it("l'id nella scheda: da solo o accanto al nome, mai due", () => {
    const riga = (v: string) => `- Pagina: ${v}`;
    expect(modulo.idScheda(riga(`Palestra (${FB})`), 'Pagina')).toBe(FB);
    expect(modulo.idScheda(riga(FB), 'pagina')).toBe(FB);
    for (const v of ['', 'Palestra Demo', `${FB} oppure ${IG}`])
      expect(modulo.idScheda(riga(v), 'Pagina'), v).toBeNull();
  });
});

describe('la guardia programma ciò che il Capo ha letto', () => {
  it('carica il file e programma il post con account, testo e data veri', () => {
    metti();
    const c = caricato();
    expect(c.updatedInput).toMatchObject({
      operationId: 'upload-media-content',
      locationId: LOCATION,
      params: {
        body: { file: { fileName: 'a.jpg', mimeType: 'image/jpeg', base64: JPG.toString('base64') } },
      },
    });
    const p = programma();
    expect(p.no).toBeNull();
    expect(p.updatedInput).toEqual({
      operationId: 'create-post',
      locationId: LOCATION,
      idempotencyKey: expect.stringMatching(/^hq-[0-9a-f]{32}$/),
      params: {
        body: {
          type: 'post',
          accountIds: [FB, IG],
          summary: TESTO,
          media: [{ url: 'https://storage.example.com/a.jpg', type: 'image/jpeg' }],
          status: 'scheduled',
          scheduleDate: '2027-01-05T17:00:00.000Z',
          userId: UTENTE,
        },
      },
    });
    expect(
      risponde(p, 'create-post', {
        tool_response: testoMcp({ results: { post: { _id: 'post0000000001' } } }),
      }),
    ).toMatch(/post programmato, id post0000000001/);
    expect(elenco()).toContain(
      `| 2027-01-05 18:00 | palestra | Facebook, Instagram | ${POST} | post0000000001 | programmato |`,
    );
    // lo stesso post due volte no, nemmeno se la bozza torna approvata
    expect(programma().no).toMatch(/già programmato/);
  });

  it("l'agente non può cambiare niente: parametri suoi ignorati", () => {
    metti({ file: [], canali: 'Facebook' });
    const p = chiama('create-post', {
      bozza: POST,
      body: { status: 'published', accountIds: ['altro'], summary: 'Sconto' },
    });
    expect(p.updatedInput?.params.body).toMatchObject({
      status: 'scheduled',
      accountIds: [FB],
      summary: TESTO,
      media: [],
    });
  });

  it('carosello: ogni file con il suo nome, nell’ordine della bozza', () => {
    metti({ formato: 'carosello', file: [`${F}b.png`, `${F}a.jpg`] });
    expect(carica().no).toMatch(/quale file.*b\.png, a\.jpg/);
    expect(programma().no).toMatch(/prima carica.*b\.png, a\.jpg/);
    caricato('a.jpg', 'https://storage.example.com/a.jpg');
    expect(programma().no).toMatch(/prima carica[^,]*b\.png\./);
    caricato('b.png', 'https://storage.example.com/b.png');
    expect(carica('a.jpg').no).toMatch(/già caricato/);
    expect(programma().updatedInput?.params.body.media).toEqual([
      { url: 'https://storage.example.com/b.png', type: 'image/png' },
      { url: 'https://storage.example.com/a.jpg', type: 'image/jpeg' },
    ]);
  });

  it('reel e storia', () => {
    metti({ formato: 'reel', file: [`${F}c.mp4`] });
    caricato();
    expect(programma().updatedInput?.params.body).toMatchObject({
      type: 'reel',
      media: [{ type: 'video/mp4' }],
    });
    metti({ formato: 'storia', testo: null }, 'storia.md');
    const c = carica(undefined, 'storia.md');
    risponde(c, 'upload-media-content', {
      tool_response: { fileId: 'x', url: 'https://storage.example.com/s.jpg' },
    });
    const body = programma('storia.md').updatedInput?.params.body;
    expect(body).toMatchObject({ type: 'story' });
    expect(body).not.toHaveProperty('summary');
  });

  it('più post approvati insieme: si dice quale', () => {
    metti({ file: [], canali: 'Facebook' });
    metti({ file: [], canali: 'Facebook', testo: 'Il secondo.' }, 'secondo.md');
    expect(chiama('create-post', {}).no).toMatch(/quale post.*secondo\.md/);
    expect(programma('manca.md').no).toMatch(/non è una tua bozza approvata/);
    expect(programma('bozze/secondo.md').updatedInput?.params.body.summary).toBe('Il secondo.');
  });

  it('senza ok, con la data passata o un file che non torna non parte', () => {
    metti({ stato: 'da-approvare' });
    expect(carica().no).toMatch(/nessuna tua bozza approvata/);
    const casi: Array<[Parti, RegExp]> = [
      [{ data: '2027-01-03 10:04' }, /data del post è passata/],
      [{ file: [] }, /Instagram vuole/],
      [{ file: [`${F}manca.jpg`] }, /non c'è/],
      [{ file: ['clienti/altro/consegne/a.jpg'] }, /non è nella cartella del cliente/],
      [{ file: [`${F}../../../altro/a.jpg`] }, /non è nella cartella del cliente/],
      [{ file: ['https://example.com/a.jpg'] }, /è un indirizzo/],
      [{ file: [`${F}finta.jpg`] }, /non è un vero JPG/],
      [{ testo: null }, /manca il testo/],
      [{ testo: 'a'.repeat(2201) }, /2200 caratteri/],
      [{ formato: 'carosello' }, /da 2 a 10/],
    ];
    writeFileSync(join(cartella, F, 'finta.jpg'), 'testo');
    for (const [p, motivo] of casi) {
      metti(p);
      expect(programma().no, JSON.stringify(p).slice(0, 80)).toMatch(motivo);
    }
    expect(existsSync(join(cartella, 'registro/post-social.jsonl'))).toBe(false);
  });

  it('senza un id nella scheda si ferma e dice quale riga', () => {
    metti();
    for (const riga of ['facebook', 'instagram', 'utente'] as const) {
      writeFileSync(join(cartella, 'clienti/palestra/scheda.md'), scheda({ [riga]: 'Palestra Demo' }));
      expect(carica().no).toContain(campi()[riga]);
    }
  });

  it('solo Sole, e in GoHighLevel solo quello', () => {
    metti();
    expect(programma().no).toMatch(/prima carica/);
    expect(chiama('create-post', { bozza: POST }, 'bruno').no).toMatch(/programma solo Sole/);
    expect(chiama('create-post', { bozza: POST }, null).no).toMatch(/la Regia non la esegue/);
    expect(chiama('delete-post', { path: { id: 'x' } }).no).toMatch(/programma solo i post/);
    expect(chiama('get-post', { path: { id: 'x' } }, 'kai').no).toBeTruthy();
  });
});

describe('mai due volte lo stesso post', () => {
  const semplice = (intestazione?: string) =>
    metti({ file: [], canali: 'Facebook', ...(intestazione ? { intestazione } : {}) });

  it('due chiamate insieme: ne passa una', () => {
    semplice();
    expect(programma().no).toBeNull();
    expect(programma().no).toMatch(/potrebbe esserci già/);
  });

  it('un no chiaro del servizio si può riprovare, con una chiave nuova, tre volte al massimo', () => {
    semplice();
    const chiavi = new Set<string | undefined>();
    for (let i = 0; i < 3; i++) {
      const p = programma();
      expect(p.no).toBeNull();
      chiavi.add(p.updatedInput?.idempotencyKey);
      expect(
        risponde(p, 'create-post', {
          hook_event_name: 'PostToolUseFailure',
          error: 'HTTP 422: scheduleDate. a@b.it',
        }),
      ).toMatch(/ha rifiutato/);
    }
    expect(chiavi.size).toBe(3);
    expect(programma().no).toMatch(/tentativi finiti/);
    expect(elenco()).toMatch(/non programmato: HTTP 422/);
    expect(elenco()).not.toContain('a@b.it');
  });

  it('una risposta che non si capisce resta in dubbio finché il Capo non ha guardato', () => {
    semplice();
    const p = programma();
    expect(risponde(p, 'create-post', { hook_event_name: 'PostToolUseFailure', error: 'timeout' })).toMatch(
      /Non riprovare/,
    );
    expect(elenco()).toMatch(/in dubbio: timeout/);
    expect(programma().no).toMatch(/riprova_il/);
    semplice('riprova_il: 2027-01-03 10:30');
    expect(programma().no).toBeNull();
    expect(programma().no).toMatch(/potrebbe esserci già/);
  });

  it('una risposta riuscita ma senza id resta in dubbio, un errore detto a parole è un no', () => {
    semplice();
    const p = programma();
    expect(
      risponde(p, 'create-post', {
        tool_response: testoMcp({ success: false, statusCode: 400, message: 'no' }),
      }),
    ).toMatch(/ha rifiutato/);
    const q = programma();
    expect(q.no).toBeNull();
    expect(risponde(q, 'create-post', { tool_response: testoMcp({ success: true }) })).toMatch(
      /Non riprovare/,
    );
  });
});

describe('è uscito davvero?', () => {
  const leggi = (post: object, adesso: string) =>
    modulo.dopoChiamata(
      {
        hook_event_name: 'PostToolUse',
        tool_use_id: 'x',
        tool_input: {
          operationId: 'get-post',
          locationId: LOCATION,
          params: { path: { id: 'post0000000001' } },
        },
        tool_response: testoMcp({ results: { post } }),
      },
      cartella,
      new Date(adesso),
    );
  beforeEach(() => {
    metti({ file: [], canali: 'Facebook' });
    risponde(programma(), 'create-post', {
      tool_response: testoMcp({ results: { post: { _id: 'post0000000001' } } }),
    });
  });

  it('segna da solo uscito, non uscito o niente ancora', () => {
    expect(leggi({ status: 'scheduled' }, '2027-01-05T17:20:00Z')).toMatch(/non si sa ancora/i);
    expect(elenco()).toMatch(/\| programmato \|/);
    expect(leggi({ status: 'failed', error: 'Token scaduto' }, '2027-01-05T17:20:00Z')).toMatch(/non uscito/);
    expect(elenco()).toMatch(/non uscito: GoHighLevel risponde: Token scaduto/);
    leggi({ status: 'published', permalink: 'https://facebook.com/p/1' }, '2027-01-05T18:00:00Z');
    expect(elenco()).toMatch(/uscito https:\/\/facebook\.com\/p\/1/);
  });

  it('Sole legge quel post, la Regia no', () => {
    const chiede = (agente: string | null) =>
      guardia.decidi(
        {
          tool_name: 'mcp__claude_ai_GHL__execute_operation',
          tool_input: {
            operationId: 'get-post',
            locationId: LOCATION,
            params: { path: { id: 'post0000000001' } },
          },
          agent_type: agente ?? undefined,
          cwd: cartella,
        },
        guardia.DATI,
        { ...guardia.AMBIENTE, riduce: () => true },
      )?.hookSpecificOutput.permissionDecision;
    expect(chiede('sole')).toBe('allow');
    expect(chiede(null)).toBe('deny');
  });
});

describe('la Regia', () => {
  const cerca = (input: object, agente: string | null = null) =>
    guardia.decidi(
      {
        tool_name: 'mcp__claude_ai_GHL__execute_operation',
        tool_input: input,
        agent_type: agente ?? undefined,
        cwd: cartella,
      },
      guardia.DATI,
      { ...guardia.AMBIENTE, riduce: () => true },
    )?.hookSpecificOutput;

  it('cerca gli account social del cliente, gli agenti no', () => {
    const utenti = {
      operationId: 'search-users',
      locationId: LOCATION,
      params: { query: { companyId: 'azienda1' } },
    };
    for (const i of [
      { operationId: 'get-account', locationId: LOCATION },
      { operationId: 'get-location', locationId: LOCATION, params: { path: { locationId: LOCATION } } },
      utenti,
    ]) {
      expect(cerca(i)?.permissionDecision, i.operationId).toBe('allow');
      expect(cerca(i, 'sole')?.permissionDecision, i.operationId).toBe('deny');
    }
    expect(
      cerca({ operationId: 'get-account', locationId: 'AltraLocation0000001' })?.permissionDecision,
    ).toBe('deny');
    expect(cerca({ ...utenti, params: { query: {} } })?.permissionDecision).toBe('deny');
  });

  it("nel terminale: l'ora e i file di una bozza, in una forma sola; i compagni niente", () => {
    const lancia = (command: string, agente?: string, tool_name = 'Bash') =>
      guardia.decidi({ tool_name, tool_input: { command }, agent_type: agente, cwd: cartella })
        ?.hookSpecificOutput.permissionDecision;
    for (const c of ['date', 'date "+%Y-%m-%d %H:%M"', `node scarica.mjs "bozze/${POST}"`]) {
      expect(lancia(c), c).toBe('allow');
      expect(lancia(c, undefined, 'PowerShell'), c).toBe('allow');
      expect(lancia(c, 'sole'), c).toBe('deny');
    }
    for (const c of [
      'date; rm x',
      'date "+%Y"; rm x',
      'date "+$(rm x)"',
      'date -s "2020-01-01"',
      `node scarica.mjs "bozze/${POST}" && dir`,
      'node scarica.mjs "bozze/../CLAUDE.md"',
      'node scarica.mjs bozze/x.md',
      'node altro.mjs "bozze/x.md"',
    ])
      expect(lancia(c), c).toBe('deny');
  });

  it('scrive lei risposta del cliente, riprova e account; il registro dei post non lo tocca nessuno', () => {
    const scrive = (file_path: string, content: string, agente?: string) =>
      guardia.decidi({
        tool_name: 'Write',
        tool_input: { file_path, content },
        agent_type: agente,
        cwd: cartella,
      })?.hookSpecificOutput.permissionDecisionReason ?? null;
    metti({ stato: 'da-approvare' });
    const b = `bozze/${POST}`;
    for (const riga of ['risposta_cliente: si, 2027-01-03', 'riprova_il: 2027-01-03 10:00']) {
      expect(scrive(b, testoBozza({ stato: 'da-approvare', intestazione: riga }), 'sole')).toMatch(
        /solo la Regia/,
      );
      expect(scrive(b, testoBozza({ stato: 'da-approvare', intestazione: riga }))).toBeNull();
    }
    const altra = scheda({ facebook: `Altra (${IG})` });
    expect(scrive('clienti/palestra/scheda.md', altra, 'sole')).toMatch(/dove escono i post/);
    expect(scrive('clienti/palestra/scheda.md', altra)).toBeNull();
    for (const f of ['registro/post-social.md', 'registro/post-social.jsonl'])
      for (const chi of ['sole', undefined])
        expect(scrive(f, 'x', chi), f).toMatch(/lo scrive HQ Light da solo/);
  });

  it('un Manager non approva un post, anche se la bozza dice che può', () => {
    mkdirSync(join(cartella, '.claude'), { recursive: true });
    writeFileSync(join(cartella, '.claude/hq-lab.json'), JSON.stringify({ role: 'manager' }));
    metti({ stato: 'da-approvare', intestazione: 'serve_capo: no\ncosto_stimato_eur: 0' });
    const h = guardia.decidi({
      tool_name: 'Edit',
      tool_input: {
        file_path: `bozze/${POST}`,
        old_string: 'stato: da-approvare',
        new_string: 'stato: approvata',
      },
      cwd: cartella,
    });
    expect(h?.hookSpecificOutput.permissionDecisionReason).toMatch(/solo il Capo/);
  });
});

describe('scaricare i file di una bozza', () => {
  const bozza = (righe: string) =>
    writeFileSync(
      join(cartella, 'bozze/visual.md'),
      `---\nstato: eseguita\nagente: Sole\ncliente: palestra\n---\n\n## Fonti\nhttps://fonte.example.com/x.jpg\n\n## Esecuzione\n${righe}\n`,
    );
  const rete = (mappa: Record<string, { corpo?: Buffer; stato?: number; verso?: string }>) => {
    const chiesti: string[] = [];
    const prendi = async (u: URL) => {
      chiesti.push(u.href);
      const r = mappa[u.href];
      if (!r) throw new Error('rete');
      return new Response(r.corpo ? new Uint8Array(r.corpo) : null, {
        status: r.stato ?? 200,
        headers: r.verso ? { location: r.verso } : {},
      });
    };
    return { prendi, chiesti };
  };
  const adesso = new Date('2027-01-03T09:00:00Z');

  it('salva immagini e video con il tipo vero, una volta sola', async () => {
    bozza(
      '- item_01, immagine 1: https://cdn.example.com/uno\n- item_02: https://cdn.example.com/due.bin (video).\n- di nuovo: https://cdn.example.com/uno',
    );
    const r = rete({
      'https://cdn.example.com/uno': { stato: 302, verso: 'https://altro.example.com/1' },
      'https://altro.example.com/1': { corpo: JPG },
      'https://cdn.example.com/due.bin': { corpo: MP4 },
    });
    const uno = { voce: 'item_01, immagine 1', file: `${F}visual-01.jpg` };
    const due = { voce: 'item_02', file: `${F}visual-02.mp4` };
    expect(await scarica.scarica(cartella, 'bozze/visual.md', { prendi: r.prendi, adesso })).toEqual([
      { ...uno, nota: 'scaricato' },
      { ...due, nota: 'scaricato' },
    ]);
    expect(readFileSync(join(cartella, `${F}visual-01.jpg`))).toEqual(JPG);
    // le fonti della bozza non sono file da scaricare
    expect(r.chiesti).not.toContain('https://fonte.example.com/x.jpg');
    r.chiesti.length = 0;
    expect(await scarica.scarica(cartella, 'bozze/visual.md', { prendi: r.prendi, adesso })).toEqual([
      { ...uno, nota: "c'era già" },
      { ...due, nota: "c'era già" },
    ]);
    expect(r.chiesti).toEqual([]);
  });

  it('solo indirizzi pubblici, anche dopo un rinvio, e solo immagini o video', async () => {
    for (const u of [
      'http://cdn.example.com/a',
      'https://127.0.0.1/a',
      'https://[::1]/a',
      'https://localhost/a',
      'https://nas.local/a',
      'https://u:p@example.com/a',
      'https://example.com:8443/a',
    ])
      expect(scarica.pubblico(u), u).toBeNull();
    bozza(
      '- a: https://cdn.example.com/a\n- b: https://cdn.example.com/b\n- c: https://192.168.1.1/c\n- d: https://cdn.example.com/d',
    );
    const r = rete({
      'https://cdn.example.com/a': { stato: 302, verso: 'https://192.168.1.1/x' },
      'https://cdn.example.com/b': { corpo: Buffer.from('<html>accedi</html>') },
    });
    const esito = await scarica.scarica(cartella, 'bozze/visual.md', { prendi: r.prendi, adesso });
    expect(Array.isArray(esito) && esito.map((x) => [x.file, x.nota.slice(0, 30)])).toEqual([
      [null, 'rimanda a un indirizzo non amm'],
      [null, "non è un'immagine né un video."],
      [null, 'indirizzo non ammesso'],
      [null, 'non si raggiunge'],
    ]);
    expect(r.chiesti).toEqual([
      'https://cdn.example.com/a',
      'https://cdn.example.com/b',
      'https://cdn.example.com/d',
    ]);
    expect(readdirSync(join(cartella, F)).filter((f) => f.startsWith('visual'))).toEqual([]);
  });

  it('un link di condivisione di Drive diventa quello del file', async () => {
    bozza('- foto: https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view?usp=sharing');
    const r = rete({ 'https://drive.google.com/uc?export=download&id=1AbCdEfGhIjKlMnOp': { corpo: PNG } });
    expect(await scarica.scarica(cartella, 'bozze/visual.md', { prendi: r.prendi, adesso })).toMatchObject([
      { file: `${F}visual-01.png` },
    ]);
  });

  it('dal terminale: dice in parole semplici cosa non va', () => {
    for (const f of ['scarica.mjs']) cpSync(join(LIGHT, f), join(cartella, f));
    bozza('Nessun file.');
    const r = spawnSync(process.execPath, ['scarica.mjs', 'bozze/visual.md'], {
      cwd: cartella,
      encoding: 'utf8',
    });
    expect(r.status).toBe(1);
    expect(r.stdout).toMatch(/Non ho scaricato niente: nella bozza non ci sono indirizzi/);
  });
});

it("l'hook dal vero: dopo la chiamata scrive il registro e lo dice all'agente", () => {
  metti({ file: [], canali: 'Facebook' });
  const p = programma();
  const r = spawnSync(process.execPath, [join(HOOK, 'post-social.mjs')], {
    cwd: cartella,
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_PROJECT_DIR: cartella },
    input: JSON.stringify({
      hook_event_name: 'PostToolUse',
      tool_use_id: p.id,
      tool_input: { operationId: 'create-post' },
      tool_response: testoMcp({ results: { post: { _id: 'post0000000009' } } }),
    }),
  });
  expect(JSON.parse(r.stdout)).toMatchObject({
    hookSpecificOutput: {
      hookEventName: 'PostToolUse',
      additionalContext: expect.stringMatching(/post0000000009/),
    },
  });
  expect(elenco()).toContain('post0000000009');
});
