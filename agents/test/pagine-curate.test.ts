import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AgentManifest } from '@hq/core';
import { describe, expect, it } from 'vitest';

/**
 * Pagine più curate (decisione 497): Iris riceve la richiesta nel messaggio che assegna il lavoro
 * (`AutomationSpec.instructions`), non nel prompt di sistema. Qui si controlla che resti dentro i suoi vincoli.
 */
const IRIS = join(dirname(fileURLToPath(import.meta.url)), '..', 'stephen-strange');
const manifest = AgentManifest.parse(JSON.parse(readFileSync(join(IRIS, 'agent.json'), 'utf8')));
const istruzioni = new Map(
  manifest.automations.flatMap((a) => (a.instructions ? [[a.id, a.instructions] as const] : [])),
);

describe('Iris: pagine ed email curate', () => {
  it('landing, funnel ed email; l’audit di una pagina esistente no', () => {
    expect([...istruzioni.keys()]).toEqual([
      'stephen-strange.landing-page',
      'stephen-strange.funnel-completo',
      'stephen-strange.email-e-sequenze',
    ]);
  });

  it('gerarchia, ritmo, palette del cliente, immagini vere o disegnate in CSS, dettagli rifiniti', () => {
    for (const [id, testo] of istruzioni) {
      expect(testo, id).toMatch(/Gerarchia tipografica netta/);
      expect(testo, id).toMatch(/Ritmo/);
      expect(testo, id).toMatch(/Palette del cliente.*Se la palette manca, non inventarla/);
      expect(testo, id).toMatch(/le foto vere del cliente\. Dove mancano, .*CSS/);
      expect(testo, id).toMatch(/Mai immagini finte di persone/);
      expect(testo, id).toMatch(/Dettagli rifiniti/);
    }
  });

  it('i vincoli tecnici restano, e chi lancia ha l’ultima parola sullo stile', () => {
    for (const [id, testo] of istruzioni) {
      expect(testo, id).toMatch(/Restano tutti i vincoli del tuo prompt/);
      expect(testo, id).toMatch(/nessuno script esterno|nessun JavaScript/);
      expect(testo, id).toMatch(/Se chi ha lanciato chiede uno stile diverso, segui la sua richiesta\.$/);
    }
    expect(istruzioni.get('stephen-strange.email-e-sequenze')).toMatch(/tabelle largo 600 px, CSS inline/);
  });
});
