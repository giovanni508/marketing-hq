import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { PendingInvite } from '@/data/types';
import { PendingInvitesView } from './pending-invites';

const invite = (p: Partial<PendingInvite> = {}): PendingInvite => ({
  id: 'inv-1',
  workspaceId: 'ws-x',
  workspaceName: 'Agenzia X',
  role: 'capo',
  invitedByName: 'Evil',
  createdAt: '2026-12-20T10:00:00.000Z',
  expiresAt: '2027-01-03T10:00:00.000Z',
  ...p,
});
const view = (p: Partial<Parameters<typeof PendingInvitesView>[0]> = {}) =>
  renderToStaticMarkup(
    <PendingInvitesView
      invites={[invite()]}
      busyId={null}
      error={null}
      onAccept={() => {}}
      onDecline={() => {}}
      {...p}
    />,
  );

describe('Inviti in attesa', () => {
  it('mostra agenzia, ruolo, chi invita, scadenza e due scelte; dice che non si entra da soli', () => {
    const html = view();
    expect(html).toContain('Inviti in attesa');
    expect(html).toContain('Agenzia X');
    expect(html).toContain('Invitato da Evil');
    expect(html).toContain('Accetta');
    expect(html).toContain('Rifiuta');
    expect(html).toContain('Non entri in nessuna finché non premi');
  });
  it('senza inviti non mostra nulla; con un errore lo dice', () => {
    expect(view({ invites: [] })).toBe('');
    expect(view({ invites: [], error: 'Invito non trovato o non più valido.' })).toContain('role="alert"');
  });
  it('mentre risponde a un invito blocca i pulsanti; senza nome di chi invita lo dice in chiaro', () => {
    expect(view({ busyId: 'inv-1' }).match(/disabled/g)?.length).toBeGreaterThanOrEqual(2);
    expect(view({ invites: [invite({ invitedByName: null })] })).toContain('una persona dell’agenzia');
  });
});
