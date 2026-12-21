import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { DraftView } from '@/data/types';
import { BulkDeleteBar, ConfirmDanger, DeleteAllPanel, DraftDeleteRow } from './elimina';

const noop = () => {};
const view = (id: string, over: Partial<DraftView> & { clientId?: string } = {}) =>
  ({
    draft: { id, clientId: over.clientId ?? 'c1', agentSlug: 'kai', status: 'pending' },
    agent: { slug: 'kai', name: 'Kai' },
    client: { id: over.clientId ?? 'c1', name: over.clientId === 'c2' ? 'Bar Sole' : 'Palestra Roma' },
    canDelete: over.canDelete ?? true,
    cannotDeleteReason: over.cannotDeleteReason ?? null,
  }) as unknown as DraftView;

describe('conferma prima di eliminare', () => {
  it('domanda chiara e due pulsanti; mentre lavora i pulsanti sono spenti', () => {
    const html = renderToStaticMarkup(
      <ConfirmDanger text="Elimini 2 bozze?" yesLabel="Sì, elimina" busy={false} onYes={noop} onNo={noop} />,
    );
    expect(html).toContain('role="alertdialog"');
    expect(html).toContain('Elimini 2 bozze?');
    expect(html).toContain('Sì, elimina');
    expect(html).not.toMatch(/disabled=""/);
    const busy = renderToStaticMarkup(
      <ConfirmDanger text="Elimini 2 bozze?" yesLabel="Sì, elimina" busy onYes={noop} onNo={noop} />,
    );
    expect(busy).toMatch(/disabled=""/);
  });
});

describe('barra della selezione multipla', () => {
  const bar = (count: number, confirming = false) =>
    renderToStaticMarkup(
      <BulkDeleteBar
        count={count}
        confirming={confirming}
        busy={false}
        onDelete={noop}
        onConfirm={noop}
        onCancelConfirm={noop}
        onExit={noop}
      />,
    );
  it('sticky in basso, sopra la navigazione del telefono', () => {
    expect(bar(0)).toContain('sticky bottom-[var(--nav-h)]');
  });
  it('senza selezione il pulsante è spento; con 3 dice quante', () => {
    expect(bar(0)).toContain('Scegli le bozze da eliminare.');
    expect(bar(0)).toMatch(/<button[^>]*disabled=""[^>]*>.*Elimina selezionate/);
    expect(bar(3)).toContain('3 selezionate');
  });
  it('la conferma dice il numero e che i file su Drive restano', () => {
    expect(bar(3, true)).toContain('Elimini 3 bozze? Non si torna indietro. I file su Drive restano.');
  });
});

describe('«Elimina tutte» con filtro', () => {
  const views = [
    view('a'),
    view('b', { clientId: 'c2' }),
    view('c', { canDelete: false, cannotDeleteReason: 'Le spese le elimina solo il Capo.' }),
  ];
  const panel = (clientId = '', confirming = false) =>
    renderToStaticMarkup(
      <DeleteAllPanel
        views={views}
        filter={{ clientId, agentSlug: '' }}
        onFilter={noop}
        confirming={confirming}
        busy={false}
        onAsk={noop}
        onConfirm={noop}
        onCancelConfirm={noop}
        onClose={noop}
      />,
    );
  it('conta quelle che se ne vanno e dice perché le altre restano', () => {
    const html = panel();
    expect(html).toContain('Se ne vanno 2 bozze.');
    expect(html).toContain('1 resta: Le spese le elimina solo il Capo.');
    expect(html).toContain('Elimina 2 bozze');
    expect(html).toContain('Tutti i clienti');
    expect(html).toContain('Bar Sole');
  });
  it('con il filtro per cliente', () => {
    expect(panel('c2')).toContain('Se ne va 1 bozza.');
    expect(panel('c2', true)).toContain('Elimini 1 bozza?');
  });
});

describe('«Elimina questa bozza» nel dettaglio', () => {
  const row = (v: DraftView, confirming = false) =>
    renderToStaticMarkup(
      <DraftDeleteRow
        v={v}
        confirming={confirming}
        busy={false}
        onAsk={noop}
        onConfirm={noop}
        onCancel={noop}
      />,
    );
  it('pulsante danger, poi la conferma', () => {
    expect(row(view('a'))).toContain('Elimina questa bozza');
    expect(row(view('a'), true)).toContain('Elimini 1 bozza?');
  });
  it('in esecuzione: niente pulsante, il motivo', () => {
    const html = row(
      view('a', {
        canDelete: false,
        cannotDeleteReason: 'È in esecuzione adesso: aspetta che finisca, poi potrai eliminarla.',
      }),
    );
    expect(html).not.toContain('Elimina questa bozza');
    expect(html).toContain('È in esecuzione adesso');
  });
});
