import { describe, expect, it } from 'vitest';
import { EMPTY_CLIENT_FORM, explainCreateError, slugifyName, validateClientForm } from './client-form';

const form = (over: Partial<typeof EMPTY_CLIENT_FORM>) => ({ ...EMPTY_CLIENT_FORM, ...over });

describe('slugifyName', () => {
  it('minuscolo, senza accenti, trattini al posto del resto', () => {
    expect(slugifyName('Pizzeria Ancora')).toBe('pizzeria-ancora');
    expect(slugifyName('  Caffè  dell\u2019Ò & Figli! ')).toBe('caffe-dell-o-figli');
    expect(slugifyName('!!!')).toBe('cliente');
  });
  it('al massimo 60 caratteri, senza trattino finale', () => {
    const s = slugifyName(`${'a'.repeat(59)} bcd`);
    expect(s.length).toBeLessThanOrEqual(60);
    expect(s.endsWith('-')).toBe(false);
  });
});

describe('validateClientForm', () => {
  it('serve solo il nome', () => {
    const r = validateClientForm(form({ name: '  Pizzeria Ancora ' }), { canAssign: false });
    expect(r.errors).toEqual({});
    expect(r.input).toMatchObject({
      name: 'Pizzeria Ancora',
      slug: null,
      accounts: [],
      assigneeUserIds: null,
    });
  });
  it('nome mancante', () => {
    const r = validateClientForm(form({}), { canAssign: false });
    expect(r.input).toBeNull();
    expect(r.errors.name).toMatch(/nome/i);
  });
  it('indirizzo occupato o scritto male', () => {
    expect(
      validateClientForm(form({ name: 'A', slug: 'a-b' }), { takenSlugs: ['a-b'], canAssign: false }).errors
        .slug,
    ).toMatch(/già un cliente/);
    expect(validateClientForm(form({ name: 'A', slug: 'A B' }), { canAssign: false }).errors.slug).toMatch(
      /minuscole/,
    );
  });
  it('l\u2019indirizzo "nuovo" è riservato alla pagina del modulo', () => {
    expect(validateClientForm(form({ name: 'Nuovo' }), { canAssign: false }).errors.slug).toMatch(
      /riservato/,
    );
    expect(
      validateClientForm(form({ name: 'Nuovo', slug: 'nuovo-bar' }), { canAssign: false }).errors,
    ).toEqual({});
  });
  it('costruisce gli account con le regole del contratto', () => {
    const r = validateClientForm(
      form({
        name: 'Palestra Demo',
        ghlLocation: 'loc_123',
        metaAdAccount: 'act_998877',
        dropboxFolder: '\\Clienti\\Palestra Demo\\',
        website: 'https://palestra.example',
        driveFolder: 'https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOp',
      }),
      { canAssign: true },
    );
    expect(r.errors).toEqual({});
    expect(r.input?.accounts).toEqual([
      { service: 'ghl', kind: 'location', externalId: 'loc_123' },
      { service: 'meta-ads', kind: 'ad_account', externalId: 'act_998877' },
      { service: 'dropbox', kind: 'folder', externalId: '/clienti/palestra demo' },
    ]);
  });
  it('id con spazi, percorso Dropbox con .., sito senza https, link Drive senza /folders/', () => {
    const r = validateClientForm(
      form({
        name: 'X',
        ghlLocation: 'due parole',
        dropboxFolder: '/clienti/../altro',
        website: 'www.sito.it',
        driveFolder: 'https://drive.google.com/file/d/xyz',
      }),
      { canAssign: false },
    );
    expect(Object.keys(r.errors).sort()).toEqual(['driveFolder', 'dropboxFolder', 'ghlLocation', 'website']);
  });
  it('le assegnazioni le manda solo chi può', () => {
    const v = form({ name: 'X', assigneeUserIds: ['u1'] });
    expect(validateClientForm(v, { canAssign: true }).input?.assigneeUserIds).toEqual(['u1']);
    expect(validateClientForm(v, { canAssign: false }).input?.assigneeUserIds).toBeNull();
  });
});

describe('explainCreateError', () => {
  it('porta l\u2019errore del DB sul campo giusto', () => {
    expect(explainCreateError("esiste già un cliente con l'indirizzo pizza").field).toBe('slug');
    expect(explainCreateError('account non ammesso o id non valido: dropbox/folder').field).toBe(
      'dropboxFolder',
    );
    expect(explainCreateError('account non ammesso o id non valido: meta-ads/page').field).toBe('metaPage');
    expect(explainCreateError('permesso negato: solo il Capo o un Manager crea i clienti').field).toBe(
      'form',
    );
    expect(explainCreateError('qualcosa di strano').message).toBe('qualcosa di strano');
  });
});

describe('explainCreateError: account scelti dal rilevamento ma già di altri', () => {
  it('Location e account Meta già collegati: errore sul campo, senza dire di chi sono', () => {
    const g = explainCreateError("Questa Location è già collegata a un'altra agenzia o a un altro cliente");
    expect(g.field).toBe('ghlLocation');
    expect(g.message).toMatch(/già collegata a un altro cliente/);
    const m = explainCreateError(
      "Questo account Meta è già collegata a un'altra agenzia o a un altro cliente",
    );
    expect(m.field).toBe('metaAdAccount');
    expect(m.message).toMatch(/già collegato a un altro cliente/);
  });
});
