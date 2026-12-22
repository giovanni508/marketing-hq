import { describe, expect, it } from 'vitest';
import {
  DRIVE_GUIDE_STEPS,
  DRIVE_LOGIN_FOLDER,
  driveAgencyRow,
  driveLoginCommand,
  validateDriveClientForm,
} from './drive-agenzia';

const ID = '123456789012-' + 'abcdefghijklmnopqrstuv.apps.googleusercontent.com';
const SECRET = 'GOCSPX-' + 'abcdefghijklmnopqrstuvwxyz12';
const row = (configured: boolean | null, light: 'green' | 'yellow' | 'red' | 'grey' | null) =>
  driveAgencyRow({ workspaceId: 'w1', name: 'Sales Process', slug: 'sales-process', configured, light });

describe('Google Drive per agenzia: logica della pagina e delle Impostazioni', () => {
  it('il comando esatto per agenzia; con uno slug storto non c’è comando', () => {
    expect(driveLoginCommand('sales-process')).toBe('pnpm hq:computer drive login --agenzia sales-process');
    expect(driveLoginCommand("x'; calc")).toBeNull();
    expect(driveLoginCommand(null)).toBeNull();
    expect(DRIVE_LOGIN_FOLDER).toBe('%USERPROFILE%\\hq-lab');
  });

  it('spia: non configurato dal Capo / da collegare / da ricollegare / collegato', () => {
    expect(row(false, 'green')).toMatchObject({
      kind: 'not_configured',
      light: 'grey',
      label: 'Il Capo non l’ha configurato',
      command: null,
    });
    expect(row(true, null)).toMatchObject({
      kind: 'to_link',
      light: 'grey',
      label: 'Da collegare',
      command: 'pnpm hq:computer drive login --agenzia sales-process',
    });
    expect(row(true, 'grey').kind).toBe('to_link');
    expect(row(true, 'yellow')).toMatchObject({ kind: 'to_link', light: 'yellow', label: 'Da ricollegare' });
    expect(row(true, 'green')).toMatchObject({ kind: 'linked', light: 'green', command: null });
  });

  it('non configurato e il Capo sono io: lo dice a me, e dice dove', () => {
    const mine = (configured: boolean) =>
      driveAgencyRow({ workspaceId: 'w1', name: 'A', slug: 'a', configured, light: null, capo: true });
    expect(mine(false)).toMatchObject({ kind: 'not_configured', yours: true, command: null });
    expect(mine(false).detail).toMatch(/Lo configuri tu.*Team, scheda Agenzia/);
    expect(mine(true).yours).toBe(false);
    expect(row(false, null).yours).toBe(false);
  });

  it('se l’agenzia non risponde (configured null) non dice mai "collegato"', () => {
    expect(row(null, 'green').kind).toBe('to_link');
  });

  it('controllo del modulo: ID che finisce con .apps.googleusercontent.com, secret GOCSPX-', () => {
    expect(validateDriveClientForm(ID, SECRET)).toEqual({});
    expect(validateDriveClientForm(` ${ID} `, ` ${SECRET} `)).toEqual({});
    const e = validateDriveClientForm('abc', 'segreto');
    expect(e.clientId).toMatch(/apps\.googleusercontent\.com/);
    expect(e.clientSecret).toMatch(/GOCSPX-/);
    // il messaggio non ripete il valore scritto
    expect(JSON.stringify(e)).not.toContain('segreto');
  });

  it('la mini-guida copre progetto Interno, Drive API, consenso Interno, client Desktop e dove incollare', () => {
    const text = DRIVE_GUIDE_STEPS.map((s) => `${s.title} ${s.body}`).join('\n');
    for (const w of ['progetto', 'Google Drive API', 'Interno', 'App desktop', 'ID client', 'client secret'])
      expect(text, w).toContain(w);
    expect(DRIVE_GUIDE_STEPS).toHaveLength(5);
  });
});
