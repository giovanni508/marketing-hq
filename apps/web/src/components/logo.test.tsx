import { existsSync, readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import manifest from '@/app/manifest';
import { Logo, SCRITTA, SIMBOLO } from './logo';

const file = (path: string) => new URL(`../../../../${path}`, import.meta.url);
const drawing = (name: string) => readFileSync(file(`docs/marchio/svg/${name}.svg`), 'utf8');

describe('il marchio di HQ Lab', () => {
  it("nell'app è lo stesso disegno di docs/marchio", () => {
    const master = drawing('orizzontale-notte');
    expect(master).toContain(`d="${SIMBOLO}"`);
    expect(master).toContain(`d="${SCRITTA}"`);
    const small = / d="(M[^"]+)"/.exec(drawing('simbolo-piccolo'))?.[1];
    expect(readFileSync(file('apps/web/src/app/icon.svg'), 'utf8')).toContain(`d="${small}"`);
  });

  it('ha un nome letto a voce, intero e compatto', () => {
    expect(renderToStaticMarkup(<Logo />)).toContain('aria-label="HQ Lab"');
    const compact = renderToStaticMarkup(<Logo compact />);
    expect(compact).toContain('aria-label="HQ Lab"');
    expect(compact).not.toContain(SCRITTA);
  });

  it("le icone dell'app installabile esistono davvero", () => {
    for (const icon of manifest().icons ?? [])
      expect(existsSync(file(`apps/web/public${icon.src}`))).toBe(true);
    expect(existsSync(file('apps/web/public/favicon.ico'))).toBe(true);
  });

  it("l'anteprima dei link conosce l'indirizzo vero anche quando costruisce Vercel (con Turborepo)", () => {
    const turbo = JSON.parse(readFileSync(file('turbo.json'), 'utf8'));
    expect(turbo.tasks.build.env).toContain('HQ_APP_URL');
  });
});
