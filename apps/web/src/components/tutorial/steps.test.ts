import { describe, expect, it } from 'vitest';
import { firstMoves, type GuideRole, guideSteps, litBox, placeCard } from './steps.ts';

const ROLES: GuideRole[] = ['capo', 'manager', 'operatore', 'viewer'];

describe('i passi della guida', () => {
  it('ogni ruolo, su computer e telefono, comincia dal benvenuto e finisce dalle cose da fare', () => {
    for (const role of ROLES)
      for (const phone of [false, true]) {
        const s = guideSteps({ role, phone });
        expect(s[0]?.id).toBe('benvenuto');
        expect(s.at(-1)?.id).toBe('inizio');
        expect(new Set(s.map((x) => x.id)).size).toBe(s.length);
        for (const x of s) {
          expect(x.text.length, x.id).toBeLessThan(215);
          expect(x.title.length, x.id).toBeLessThan(40);
        }
      }
  });

  it('chi decide lo legge, e solo il Capo legge che spese e pubblicazioni sono sue', () => {
    const text = (role: GuideRole) =>
      guideSteps({ role, phone: false }).find((s) => s.id === 'approvazioni')?.text ?? '';
    expect(text('capo')).toContain('senza il tuo ok');
    expect(text('manager')).toContain('le approva il Capo');
    expect(text('operatore')).toContain('il Capo e i Manager');
    expect(text('viewer')).toContain('il Capo e i Manager');
  });

  it('chi guarda soltanto non legge di ordini né di computer da collegare', () => {
    const ids = guideSteps({ role: 'viewer', phone: false }).map((s) => s.id);
    expect(ids).toContain('chat');
    expect(ids).not.toContain('ordine');
    expect(ids).not.toContain('claude');
  });

  it('i piani di tutti i clienti hanno il loro passo, per ogni ruolo', () => {
    for (const role of ROLES) {
      const s = guideSteps({ role, phone: false });
      const i = s.findIndex((x) => x.mark === 'piani');
      expect(s[i]?.text).toContain('calendario');
      expect(s[i + 1]?.mark).toBe('clienti');
    }
    expect(guideSteps({ role: 'viewer', phone: false }).find((s) => s.id === 'piani')?.text).not.toContain(
      'approvi',
    );
  });

  it('sul telefono si illuminano le cose che sul telefono ci sono', () => {
    const marks = guideSteps({ role: 'capo', phone: true }).map((s) => s.mark);
    expect(marks).toContain('agenti');
    expect(marks).toContain('ordine');
    expect(marks).not.toContain('stanza');
  });
});

describe('le prime cose da fare', () => {
  it('seguono lo stato vero; finché non si sa, niente spunta e niente «da fare»', () => {
    const at = { role: 'capo' as const, claude: true, clients: 2, runs: 0, decided: null };
    expect(firstMoves(at).map((m) => [m.id, m.done])).toEqual([
      ['claude', true],
      ['cliente', true],
      ['ordine', false],
      ['approva', null],
    ]);
  });

  it('un Operatore non aggiunge clienti e non decide; un Viewer trova dove guardare', () => {
    const at = { claude: null, clients: 0, runs: 0, decided: 0 };
    expect(firstMoves({ ...at, role: 'operatore' }).map((m) => m.id)).toEqual(['claude', 'ordine']);
    expect(firstMoves({ ...at, role: 'viewer' }).map((m) => m.id)).toEqual(['officina', 'clienti']);
  });
});

describe('dove sta la scheda', () => {
  const pc = { w: 1440, h: 900 };
  const tel = { w: 390, h: 844 };
  const card = { w: 380, h: 220 };
  const inside = (p: { x: number; y: number }, c: { w: number; h: number }, s: { w: number; h: number }) => {
    expect(p.x).toBeGreaterThanOrEqual(12);
    expect(p.y).toBeGreaterThanOrEqual(12);
    expect(p.x + c.w).toBeLessThanOrEqual(s.w - 12);
    expect(p.y + c.h).toBeLessThanOrEqual(s.h - 12);
  };

  it('accanto alla voce del menu, a destra', () => {
    const lit = litBox({ x: 16, y: 180, w: 74, h: 58 }, pc, false);
    const p = placeCard(lit, card, pc);
    expect(p.x).toBeGreaterThan(lit.x + lit.w);
    inside(p, card, pc);
  });

  it('a sinistra della chat', () => {
    const lit = litBox({ x: 1086, y: 72, w: 344, h: 818 }, pc, false);
    const p = placeCard(lit, card, pc);
    expect(p.x + card.w).toBeLessThan(lit.x);
    inside(p, card, pc);
  });

  it('sul telefono sopra alla barra in basso, e sotto a ciò che sta in alto', () => {
    const c = { w: 366, h: 230 };
    const nav = litBox({ x: 70, y: 788, w: 60, h: 56 }, tel, true);
    const up = placeCard(nav, c, tel);
    expect(up.y + c.h).toBeLessThan(nav.y);
    const todo = litBox({ x: 16, y: 64, w: 358, h: 200 }, tel, true);
    expect(placeCard(todo, c, tel).y).toBeGreaterThan(todo.y + todo.h);
  });

  it('un elemento lungo quanto lo schermo lascia il posto alla scheda', () => {
    const list = litBox({ x: 16, y: 80, w: 358, h: 1900 }, tel, true);
    expect(list.h).toBeLessThan(tel.h / 2);
    const c = { w: 366, h: 230 };
    inside(placeCard(list, c, tel), c, tel);
  });

  it('dentro alla stanza quando fuori non c’è posto, in mezzo quando non c’è niente da illuminare', () => {
    const room = litBox({ x: 100, y: 130, w: 960, h: 660 }, { w: 1180, h: 900 }, false);
    inside(placeCard(room, card, { w: 1180, h: 900 }), card, { w: 1180, h: 900 });
    expect(placeCard(null, card, pc)).toEqual({ x: 530, y: 340 });
  });

  it('su uno schermo basso la scheda non esce mai dall’alto', () => {
    expect(placeCard(null, { w: 366, h: 400 }, { w: 390, h: 380 }).y).toBe(12);
  });
});
