import type { DriveClientStatus } from '@hq/core/browser';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { driveAgencyRow } from '@/lib/drive-agenzia';
import { DriveClientPanelView } from './drive-client-panel';
import { DriveSection } from './drive-section';

const ID = '123456789012-' + 'abcdefghijklmnopqrstuv.apps.googleusercontent.com';
const WS = '00000000-0000-4000-8000-000000000002';
const none: DriveClientStatus = {
  workspaceId: WS,
  configured: false,
  clientIdMasked: null,
  clientId: null,
  updatedAt: null,
};
const set: DriveClientStatus = {
  workspaceId: WS,
  configured: true,
  clientIdMasked: '123456…apps.googleusercontent.com',
  clientId: null,
  updatedAt: '2026-12-20T10:00:00.000Z',
};
const view = (status: DriveClientStatus, canManage: boolean) =>
  renderToStaticMarkup(<DriveClientPanelView status={status} canManage={canManage} />);

describe('Impostazioni: Google Drive dell’agenzia', () => {
  it('il Capo, non configurato: modulo con ID client e secret (campo password), guida aperta, nessun Rimuovi', () => {
    const html = view(none, true);
    expect(html).toContain('Non configurato');
    expect(html).toMatch(/type="password"[^>]*/);
    expect(html).toContain('ID client');
    expect(html).toContain('Client secret');
    expect(html).toContain('Salva il client');
    expect(html).toMatch(/<details[^>]*open/);
    for (const w of ['Interno', 'Google Drive API', 'App desktop']) expect(html).toContain(w);
    expect(html).not.toContain('Rimuovi');
  });

  it('il Capo, configurato: vede l’ID intero, può sostituire e rimuovere; il secret non c’è da nessuna parte', () => {
    const html = view({ ...set, clientId: ID }, true);
    expect(html).toContain('Configurato');
    expect(html).toContain(ID);
    expect(html).toContain('Sostituisci il client');
    expect(html).toContain('Rimuovi');
    expect(html).not.toContain('GOCSPX-abc');
    expect(html).not.toMatch(/<input[^>]*value="GOCSPX/);
  });

  it('chi non è Capo vede solo lo stato e l’ID mascherato: nessun campo, nessun pulsante', () => {
    const html = view(set, false);
    expect(html).toContain('Configurato');
    expect(html).toContain('123456…apps.googleusercontent.com');
    expect(html).not.toContain('<input');
    expect(html).not.toContain('<button');
    expect(html).not.toContain('abcdefghijklmnop');
    const no = view(none, false);
    expect(no).toContain('Il Capo non ha ancora configurato Google Drive');
    expect(no).not.toContain('<input');
  });
});

describe('Collega Claude: la spia di Drive per agenzia', () => {
  const rows = [
    driveAgencyRow({ workspaceId: 'a', name: 'Focusin', slug: 'focusin', configured: true, light: 'green' }),
    driveAgencyRow({
      workspaceId: 'b',
      name: 'Sales Process',
      slug: 'sales-process',
      configured: true,
      light: null,
    }),
    driveAgencyRow({ workspaceId: 'c', name: 'Altra', slug: 'altra', configured: false, light: null }),
  ];
  const html = renderToStaticMarkup(<DriveSection rows={rows} />);

  it('collegato / da collegare con il comando esatto / il Capo non l’ha configurato', () => {
    expect(html).toContain('Collegato');
    expect(html).toContain('Da collegare');
    expect(html).toContain('Il Capo non l’ha configurato');
    expect(html).toContain('pnpm hq:computer drive login --agenzia sales-process');
    expect(html).toContain('%USERPROFILE%\\hq-lab');
  });
  it('il comando compare solo dove c’è da collegare', () => {
    expect(html).not.toContain('drive login --agenzia focusin');
    expect(html).not.toContain('drive login --agenzia altra');
  });
  it('senza righe (es. solo Viewer) non disegna niente', () => {
    expect(renderToStaticMarkup(<DriveSection rows={[]} />)).toBe('');
  });
});
