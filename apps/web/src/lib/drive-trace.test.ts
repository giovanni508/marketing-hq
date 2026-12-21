import { describe, expect, it } from 'vitest';
import { draftDriveState, runDriveState } from './drive-trace';

const link = (name: string, url = `https://drive.google.com/file/d/${name}/view`) => ({
  fileId: name,
  name,
  url,
  mimeType: 'text/markdown',
  logicalPath: '06_Report',
});

describe('Drive di una bozza (decisioni 447-452)', () => {
  it('senza file: avviso rosso, del cliente o dell’agenzia', () => {
    expect(draftDriveState({ driveLinks: [], clientId: 'c1' }).missing).toBe(
      'Non salvato su Drive: collega la cartella del cliente',
    );
    expect(draftDriveState({ driveLinks: [], clientId: null }).missing).toContain("cartella dell'agenzia");
  });

  it('con file: i link (solo https), esito non dovuto, in attesa o salvato', () => {
    const s = draftDriveState({
      driveLinks: [link('Bozza'), link('Strano', 'javascript:alert(1)')],
      clientId: 'c1',
    });
    expect(s.missing).toBeNull();
    expect(s.links.map((l) => l.name)).toEqual(['Bozza']);
    expect(s.outcome).toBe('none');
    expect(draftDriveState({ driveLinks: [link('B')], clientId: 'c1', outcomeDue: true }).outcome).toBe(
      'waiting',
    );
    expect(
      draftDriveState({
        driveLinks: [link('B')],
        clientId: 'c1',
        outcomeDue: true,
        outcomeFileAt: '2026-12-21T10:00:00.000Z',
      }).outcome,
    ).toBe('saved');
  });
});

describe('Drive di una run', () => {
  it('run vecchie o senza file: niente riquadro', () => {
    expect(runDriveState(null, true)).toBeNull();
    expect(runDriveState({ summary: 'x' }, true)).toBeNull();
  });

  it('file salvati e titoli rimasti solo in HQ, con il motivo', () => {
    const s = runDriveState(
      {
        files: [
          { name: 'Report.md', url: 'https://drive.google.com/r' },
          { name: 'Rotto', url: 'http://x' },
        ],
        drive: { saved: 1, notSaved: ['Bozza – A'], reason: 'no_folder', error: null, skipped: null },
      },
      true,
    );
    expect(s?.links).toEqual([{ name: 'Report.md', url: 'https://drive.google.com/r' }]);
    expect(s?.missing).toEqual({
      message: 'Non salvato su Drive: collega la cartella del cliente',
      titles: ['Bozza – A'],
    });
    expect(
      runDriveState({ files: [], drive: { notSaved: ['X'], reason: 'error' } }, true)?.missing?.message,
    ).toContain('non è riuscito');
    expect(runDriveState({ files: [], drive: { notSaved: [], skipped: 'quiet' } }, true)?.quiet).toBe(true);
  });
});
