import { describe, expect, it, vi } from 'vitest';
import { enableZenoAndResend, zenoOfferLabel, zenoOfferQuestion } from './zeno-offer';

const offer = { kind: 'enable_zeno', clientId: 'cli_1', clientName: 'Palestra Demo' } as const;
const reply = { reply: 'Ricevuto.', launch: null };

describe('Accendi Zeno per <cliente>', () => {
  it('etichetta e domanda di conferma nominano il cliente', () => {
    expect(zenoOfferLabel(offer)).toBe('Accendi Zeno per Palestra Demo');
    expect(zenoOfferQuestion(offer)).toContain('Palestra Demo');
  });

  it('accende Zeno per quel cliente e solo dopo rimanda lo stesso ordine', async () => {
    const calls: string[] = [];
    const api = {
      setClientAgent: vi.fn(async () => void calls.push('accendi')),
      orderToFury: vi.fn(async () => {
        calls.push('ordine');
        return reply;
      }),
    };
    const r = await enableZenoAndResend(api, 'ws_1', offer, 'prepara il piano');
    expect(r).toBe(reply);
    expect(calls).toEqual(['accendi', 'ordine']);
    expect(api.setClientAgent).toHaveBeenCalledWith('ws_1', 'cli_1', 'nick-fury', true);
    expect(api.orderToFury).toHaveBeenCalledWith('ws_1', { text: 'prepara il piano', clientId: 'cli_1' });
  });

  it('se l’accensione non è permessa l’ordine non viene rimandato', async () => {
    const api = {
      setClientAgent: vi.fn(async () => {
        throw new Error('permesso negato');
      }),
      orderToFury: vi.fn(async () => reply),
    };
    await expect(enableZenoAndResend(api, 'ws_1', offer, 'x')).rejects.toThrow('permesso negato');
    expect(api.orderToFury).not.toHaveBeenCalled();
  });
});
