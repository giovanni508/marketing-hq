import { describe, expect, it } from 'vitest';
import type { DriveFileEntry, RunContext } from '../src/index.ts';
import { isReadableMaterial, pickMaterials, renderContext } from '../src/index.ts';

/** Quali file del cliente entrano in una run (decisione 556). */
const file = (name: string, giorno: number, over: Partial<DriveFileEntry> = {}): DriveFileEntry => ({
  id: `00000000-0000-4000-8000-${String(giorno).padStart(12, '0')}`,
  workspaceId: '00000000-0000-4000-8000-000000000002',
  clientId: '00000000-0000-4000-8000-0000000000c1',
  driveFileId: name,
  name,
  mimeType: 'application/octet-stream',
  logicalPath: '01_Materiali cliente',
  url: `https://drive.google.com/file/d/${name}/view`,
  sizeBytes: 1,
  modifiedAt: `2026-12-${String(giorno).padStart(2, '0')}T09:00:00.000Z`,
  uploadedByName: 'Cliente',
  runId: null,
  draftId: null,
  deletedAt: null,
  indexedAt: '2026-12-22T09:00:00.000Z',
  ...over,
});

describe('scelta dei materiali', () => {
  it('le ultime foto non fanno uscire il listino', () => {
    const foto = Array.from({ length: 15 }, (_, i) => file(`foto-${i}.jpg`, 10 + i));
    const { materials, omitted } = pickMaterials([
      ...foto,
      file('listino.xlsx', 1),
      file('brand.pdf', 2),
      file('vecchio.docx', 3, { deletedAt: '2026-12-20T00:00:00.000Z' }),
    ]);
    expect(materials.slice(0, 2).map((m) => m.name)).toEqual(['brand.pdf', 'listino.xlsx']);
    expect(materials).toHaveLength(14);
    expect(omitted).toBe(3);
    expect(materials[2]?.name).toBe('foto-14.jpg');
  });

  it('riconosce i documenti anche dal tipo, come i file nativi di Google', () => {
    const di = (mimeType: string, name = 'senza estensione') => isReadableMaterial({ name, mimeType });
    expect(di('application/vnd.google-apps.spreadsheet')).toBe(true);
    expect(di('application/vnd.google-apps.document')).toBe(true);
    expect(di('application/pdf')).toBe(true);
    expect(di('application/vnd.google-apps.form')).toBe(false);
    expect(di('image/png', 'logo.png')).toBe(false);
    expect(di('video/mp4', 'reel.mp4')).toBe(false);
  });
});

describe('elenco nel prompt', () => {
  const contesto = (over: Partial<RunContext>): RunContext =>
    ({
      client: null,
      playbooks: [],
      memory: [],
      lessons: [],
      driveMaterials: [],
      options: {},
      budget: {
        maxPerRunEur: 0,
        workspaceMonthlyCapEur: 0,
        clientMonthlyCapEur: null,
        spentThisMonthEur: 0,
      },
      timezone: 'Europe/Rome',
      ...over,
    }) as RunContext;

  it('documenti con la data nel fuso dell’agenzia, poi foto, poi quanti restano fuori', () => {
    const testo = renderContext(
      contesto({
        driveMaterials: [
          file('listino.xlsx', 1, { modifiedAt: '2026-12-31T23:30:00.000Z' }),
          file('sala.jpg', 2, { mimeType: 'image/jpeg' }),
        ],
        driveMaterialsOmitted: 1,
      }),
      [
        {
          name: 'listino.xlsx',
          logicalPath: '01_Materiali cliente',
          url: 'https://x',
          text: 'A'.repeat(9000),
        },
      ],
      null,
    );
    expect(testo).toContain('01_Materiali cliente/listino.xlsx, modificato il 01/01/2027');
    expect(testo).toMatch(/Foto, video e altri file \(qui solo nome e link\):\n- .*sala\.jpg/);
    expect(testo).toContain("Nelle stesse cartelle c'è un altro file.");
    // un listino di 9.000 caratteri entra intero
    expect(testo).not.toContain('troncato');
  });
});
