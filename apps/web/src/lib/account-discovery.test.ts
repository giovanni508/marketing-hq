import type { AccountDiscovery } from '@hq/core/browser';
import { describe, expect, it } from 'vitest';
import {
  canDetectAccounts,
  candidateOf,
  DISCOVERY_STEPS,
  elapsedText,
  explainLinkError,
  explainStartError,
  hasGhlLocation,
  hintsFor,
  isLinked,
  matchLabel,
  matchPercent,
  phaseText,
  queueWarning,
  stepIndex,
  viewOf,
} from './account-discovery';

const base: AccountDiscovery = {
  id: '00000000-0000-4000-8000-000000000001',
  workspaceId: '00000000-0000-4000-8000-000000000002',
  clientId: null,
  requestedBy: '00000000-0000-4000-8000-0000000000a1',
  hints: { name: 'Pizzeria Ancora', website: null, keywords: [] },
  kind: 'account',
  phase: 'in_coda',
  ghl: null,
  meta: null,
  locationId: null,
  social: null,
  error: null,
  jobId: null,
  cancelRequestedAt: null,
  createdAt: '2026-12-21T10:00:00.000Z',
  updatedAt: '2026-12-21T10:00:00.000Z',
  finishedAt: null,
};
const cand = {
  externalId: 'kQ3vN8xZp2LmR7tYb4Wc',
  name: 'Pizzeria Ancora',
  url: null,
  score: 0.9,
  reason: 'x',
};

describe("rilevamento account: logica dell'app", () => {
  it('solo Capo e Manager', () => {
    expect(canDetectAccounts('capo')).toBe(true);
    expect(canDetectAccounts('manager')).toBe(true);
    for (const r of ['operatore', 'viewer', null, undefined] as const)
      expect(canDetectAccounts(r)).toBe(false);
  });

  it('fasi: testo e passo per ognuna, tre passi in ordine', () => {
    expect(DISCOVERY_STEPS.account.map((s) => s.phase)).toEqual(['in_coda', 'cerco_ghl', 'cerco_meta']);
    expect(DISCOVERY_STEPS.social.map((s) => s.phase)).toEqual(['in_coda', 'cerco_social']);
    expect(phaseText('cerco_social')).toMatch(/Facebook, Instagram e l’utente/);
    expect(stepIndex('cerco_social')).toBe(1);
    expect(phaseText('cerco_ghl')).toMatch(/GoHighLevel/);
    expect(phaseText('cerco_meta')).toMatch(/Meta Ads/);
    expect(phaseText('in_coda')).toMatch(/computer/);
    expect([
      stepIndex('in_coda'),
      stepIndex('cerco_ghl'),
      stepIndex('cerco_meta'),
      stepIndex('fatto'),
    ]).toEqual([0, 1, 2, 3]);
  });

  it('tempo trascorso in parole', () => {
    expect(elapsedText(0)).toBe('da 0 secondi');
    expect(elapsedText(1500)).toBe('da 1 secondo');
    expect(elapsedText(12_000)).toBe('da 12 secondi');
    expect(elapsedText(60_000)).toBe('da 1 minuto');
    expect(elapsedText(125_000)).toBe('da 2 minuti e 5 secondi');
  });

  it("computer spento: l'avviso compare solo in coda e dopo 20 secondi", () => {
    expect(queueWarning('in_coda', 5_000)).toBeNull();
    expect(queueWarning('in_coda', 20_000)).toMatch(/probabilmente è spento/);
    expect(queueWarning('cerco_ghl', 60_000)).toBeNull();
  });

  it('corrispondenza: percentuale e giudizio', () => {
    expect(matchPercent(0.874)).toBe(87);
    expect(matchPercent(2)).toBe(100);
    expect(matchPercent(-1)).toBe(0);
    expect([matchLabel(0.9), matchLabel(0.6), matchLabel(0.2)]).toEqual(['alta', 'media', 'bassa']);
  });

  it('indizi: serve il nome; il sito solo se valido', () => {
    expect(hintsFor({ name: '   ' })).toBeNull();
    expect(hintsFor({ name: ' Pizzeria Ancora ', website: 'https://www.x.it' })).toEqual({
      name: 'Pizzeria Ancora',
      website: 'https://www.x.it',
      keywords: [],
    });
    expect(hintsFor({ name: 'X', website: 'x.it' })?.website).toBeNull();
    expect(hintsFor({ name: 'X', website: 'javascript:alert(1)' })?.website).toBeNull();
    expect(hintsFor({ name: 'a'.repeat(200) })?.name).toHaveLength(120);
  });

  it('dalla riga del DB a ciò che si mostra', () => {
    expect(viewOf(null)).toEqual({ kind: 'idle' });
    expect(viewOf({ ...base, phase: 'annullato' })).toEqual({ kind: 'idle' });
    for (const phase of ['in_coda', 'cerco_ghl', 'cerco_meta'] as const)
      expect(viewOf({ ...base, phase }).kind).toBe('running');
    expect(viewOf({ ...base, phase: 'fatto' }).kind).toBe('done');
    expect(viewOf({ ...base, phase: 'errore', error: 'Computer spento.' })).toEqual({
      kind: 'failed',
      message: 'Computer spento.',
    });
    expect(viewOf({ ...base, phase: 'errore' })).toMatchObject({ kind: 'failed' });
  });

  it('candidato scelto e account già collegati', () => {
    const d = {
      ...base,
      phase: 'fatto' as const,
      ghl: { status: 'ok' as const, message: '', candidates: [cand] },
    };
    expect(candidateOf(d, 'ghl', cand.externalId)).toEqual(cand);
    expect(candidateOf(d, 'ghl', null)).toBeNull();
    expect(candidateOf(d, 'ghl', 'altro')).toBeNull();
    expect(candidateOf(d, 'meta', cand.externalId)).toBeNull();
    const linked = [{ service: 'ghl', kind: 'location', externalId: 'KQ3VN8XZP2LMR7TYB4WC' }];
    expect(isLinked(linked, 'ghl', cand.externalId)).toBe(true);
    expect(isLinked(linked, 'meta', cand.externalId)).toBe(false);
    expect(hasGhlLocation(linked)).toBe(true);
    expect(hasGhlLocation([{ service: 'meta-ads', kind: 'ad_account' }])).toBe(false);
  });

  it('errori leggibili, mai di chi è la risorsa', () => {
    expect(
      explainLinkError("Questa Location è già collegata a un'altra agenzia o a un altro cliente"),
    ).toMatch(/già collegata a un'altra agenzia o a un altro cliente\.$/);
    expect(explainLinkError('questo cliente ha già una Location GoHighLevel collegata')).toMatch(
      /ha già una Location/,
    );
    expect(
      explainLinkError('permesso negato: collega gli account solo il Capo o il Manager del cliente'),
    ).toMatch(/ruolo non permette/);
    expect(explainLinkError('')).toMatch(/Non sono riuscito a collegare/);
    expect(
      explainStartError('permesso negato: solo il Capo o un Manager rileva gli account di un cliente'),
    ).toMatch(/Solo il Capo o un Manager/);
    expect(
      explainStartError('permesso negato: puoi rilevare gli account solo di un cliente che segui'),
    ).toMatch(/clienti che segui/);
    expect(explainStartError('scrivi almeno il nome del cliente')).toMatch(/nome del cliente/);
  });
});
