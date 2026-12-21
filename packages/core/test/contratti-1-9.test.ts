import { describe, expect, it } from 'vitest';
import {
  CONTRACTS_VERSION,
  DriveClientId,
  DriveClientInput,
  DriveClientSecret,
  isContractsVersionSupported,
  maskDriveClientId,
} from '../src/index.ts';

/** Contratti 1.9: client OAuth Google di ogni agenzia (docs/guide/google-drive-agenzia.md). */
describe('contratti 1.9', () => {
  const ID = '123456789012-' + 'abcdefghijklmnopqrstuv.apps.googleusercontent.com';
  const SECRET = 'GOCSPX-' + 'abcdefghijklmnopqrstuvwxyz12';
  const WS = '00000000-0000-4000-8000-000000000002';

  it('versione compatibile con i moduli che dichiarano 1.8', () => {
    expect(CONTRACTS_VERSION).toMatch(/^1\.(9|[1-9][0-9])\./);
    expect(isContractsVersionSupported('1.8', CONTRACTS_VERSION)).toBe(true);
  });

  it('ID client: deve finire con .apps.googleusercontent.com, con lunghezza massima', () => {
    expect(DriveClientId.safeParse(ID).success).toBe(true);
    expect(DriveClientId.safeParse(`  ${ID}  `).data).toBe(ID);
    for (const bad of [
      '123456789012-abc.example.com',
      'apps.googleusercontent.com',
      `${'a'.repeat(160)}.apps.googleusercontent.com`,
      'x y-abcdefgh.apps.googleusercontent.com',
    ])
      expect(DriveClientId.safeParse(bad).success, bad).toBe(false);
  });

  it('client secret: GOCSPX- e lunghezza plausibile', () => {
    expect(DriveClientSecret.safeParse(SECRET).success).toBe(true);
    for (const bad of [
      '',
      'GOCSPX-',
      'GOCSPX-corto',
      'abcdefghijklmnopqrstuvwxyz',
      `GOCSPX-${'a'.repeat(200)}`,
    ])
      expect(DriveClientSecret.safeParse(bad).success, bad).toBe(false);
    expect(DriveClientInput.safeParse({ workspaceId: WS, clientId: ID, clientSecret: SECRET }).success).toBe(
      true,
    );
  });

  it('mascheratura: solo le prime cifre e il dominio', () => {
    expect(maskDriveClientId(ID)).toBe('123456…apps.googleusercontent.com');
    expect(maskDriveClientId(ID)).not.toContain('abcdefgh');
  });
});
