import { describe, expect, it } from 'vitest';
import { inviteExpiry, inviteMessage } from './invite-text';

describe('inviteMessage', () => {
  it('nome, ruolo, indirizzo dell\u2019app, email invitata e scadenza', () => {
    const t = inviteMessage({
      name: 'Mario Rossi',
      email: 'mario@example.com',
      role: 'manager',
      workspaceName: 'Sales Process',
      appUrl: 'https://hq.example.app',
      expiresAt: '2026-12-31T07:00:00.000Z',
    });
    expect(t).toContain('Ciao Mario, ti ho invitato in Sales Process su HQ Lab come Manager.');
    expect(t).toContain('https://hq.example.app');
    expect(t).toContain('mario@example.com');
    expect(t).toContain('fino al 31 dicembre');
  });
  it('senza nome e senza scadenza', () => {
    const t = inviteMessage({
      email: 'a@b.it',
      role: 'viewer',
      workspaceName: 'Giovanni',
      appUrl: 'http://x',
    });
    expect(t.startsWith('Ciao, ti ho invitato')).toBe(true);
    expect(t).not.toContain('vale fino');
  });
  it('non mette mai codici o token', () => {
    expect(
      inviteMessage({ email: 'a@b.it', role: 'capo', workspaceName: 'W', appUrl: 'http://x' }),
    ).not.toMatch(/token|codice|password/i);
  });
});

describe('inviteExpiry', () => {
  const now = Date.parse('2026-12-20T12:00:00Z');
  it('giorni, oggi, scaduto', () => {
    expect(inviteExpiry('2026-12-31T12:00:00Z', now)).toEqual({
      label: 'Scade fra 11 giorni',
      expired: false,
    });
    expect(inviteExpiry('2026-12-20T20:00:00Z', now)).toEqual({ label: 'Scade oggi', expired: false });
    expect(inviteExpiry('2026-12-19T12:00:00Z', now).expired).toBe(true);
  });
});
