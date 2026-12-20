import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HIDDEN_ARG, loginItemOptions, SettingsStore, shouldShowWindowAtStart } from '../src/settings.ts';

function store() {
  const dir = mkdtempSync(join(tmpdir(), 'hq-settings-'));
  const file = join(dir, 'sub', 'computer-app.json');
  return { file, store: new SettingsStore(file) };
}

describe('preferenze: partenza automatica', () => {
  it('di default è accesa e la guida non è fatta', () => {
    expect(store().store.read()).toEqual({ version: 1, autostart: true, setupDone: false });
  });

  it('si spegne e si riaccende, e il file resta (scrittura atomica, solo preferenze)', () => {
    const { file, store: s } = store();
    s.update({ autostart: false });
    expect(s.read().autostart).toBe(false);
    s.update({ setupDone: true });
    expect(s.read()).toEqual({ version: 1, autostart: false, setupDone: true });
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ version: 1, autostart: false, setupDone: true });
    s.update({ autostart: true });
    expect(s.read().autostart).toBe(true);
  });

  it('un file rovinato non rompe l app: valori di default', () => {
    const { file, store: s } = store();
    s.update({ setupDone: true });
    writeFileSync(file, '{ non json');
    expect(s.read()).toEqual({ version: 1, autostart: true, setupDone: false });
    writeFileSync(file, JSON.stringify({ autostart: 'si', setupDone: 'si' }));
    expect(s.read()).toEqual({ version: 1, autostart: true, setupDone: false });
  });

  it('elemento di avvio: parte nascosta, solo per l app installata su Windows e macOS', () => {
    expect(loginItemOptions({ autostart: true }, { packaged: true, platform: 'win32' })).toEqual({
      openAtLogin: true,
      args: [HIDDEN_ARG],
    });
    expect(loginItemOptions({ autostart: false }, { packaged: true, platform: 'win32' })).toEqual({
      openAtLogin: false,
      args: [],
    });
    expect(loginItemOptions({ autostart: true }, { packaged: false, platform: 'win32' })).toBeNull();
    expect(loginItemOptions({ autostart: true }, { packaged: true, platform: 'linux' })).toBeNull();
    expect(
      loginItemOptions({ autostart: true }, { packaged: true, platform: 'win32', disabled: true }),
    ).toBeNull();
  });

  it('la finestra si apre alla prima volta e quando l app parte da sola resta nella tray', () => {
    expect(shouldShowWindowAtStart([], { setupDone: false })).toBe(true);
    expect(shouldShowWindowAtStart([HIDDEN_ARG], { setupDone: false })).toBe(true);
    expect(shouldShowWindowAtStart([], { setupDone: true })).toBe(true);
    expect(shouldShowWindowAtStart(['x.exe', HIDDEN_ARG], { setupDone: true })).toBe(false);
  });
});
