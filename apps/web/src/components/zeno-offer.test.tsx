import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ZenoOfferView } from './zeno-offer';

const offer = { kind: 'enable_zeno', clientId: 'cli_1', clientName: 'Palestra Demo' } as const;
const view = (p: Partial<Parameters<typeof ZenoOfferView>[0]> = {}) =>
  renderToStaticMarkup(
    <ZenoOfferView
      offer={offer}
      asking={false}
      busy={false}
      error={null}
      onAsk={() => {}}
      onCancel={() => {}}
      onConfirm={() => {}}
      {...p}
    />,
  );

describe('pulsante "Accendi Zeno per <cliente>"', () => {
  it('prima è un pulsante con il nome del cliente, senza conferma', () => {
    const html = view();
    expect(html).toContain('Accendi Zeno per Palestra Demo');
    expect(html).not.toContain('Sì, accendi e rimanda');
  });
  it('dopo il primo tocco chiede conferma, con "No" per rinunciare', () => {
    const html = view({ asking: true });
    expect(html).toContain('Accendo Zeno per Palestra Demo e rimando l&#x27;ordine?');
    expect(html).toContain('Sì, accendi e rimanda');
    expect(html).toContain('>No<');
  });
  it('mostra l’errore e blocca i pulsanti mentre lavora', () => {
    const html = view({ asking: true, busy: true, error: 'permesso negato' });
    expect(html).toContain('role="alert"');
    expect(html).toContain('permesso negato');
    expect(html.match(/disabled/g)?.length).toBeGreaterThanOrEqual(2);
  });
});
