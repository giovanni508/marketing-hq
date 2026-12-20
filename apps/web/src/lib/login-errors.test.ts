import { describe, expect, it } from 'vitest';
import { loginErrorText } from './login-errors.ts';

describe('errori di accesso leggibili', () => {
  it('traduce i codici di /auth/* e non lascia mai un codice crudo', () => {
    expect(loginErrorText(null)).toBeNull();
    for (const c of ['link_scaduto', 'link_non_valido', 'accesso_negato', 'configurazione'])
      expect(loginErrorText(c)).toMatch(/[a-z]{4,} [a-z]{2,}/);
    expect(loginErrorText('<script>')).toBe('Accesso non riuscito: riprova.');
  });
});
