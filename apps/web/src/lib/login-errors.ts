/** Errori di `/auth/confirm`, `/auth/google` e `/auth/callback` (`/login?errore=<codice>`), in chiaro. */
export const LOGIN_ERROR_TEXT: Record<string, string> = {
  link_scaduto: 'Il link è scaduto o è già stato usato: chiedine uno nuovo.',
  link_non_valido: 'Il link non è valido: chiedine uno nuovo.',
  accesso_negato: 'Accesso con Google non riuscito: riprova.',
  configurazione: 'Il server non è configurato correttamente: avvisa chi gestisce HQ Lab.',
};

export const loginErrorText = (code: string | null): string | null =>
  code ? (LOGIN_ERROR_TEXT[code] ?? 'Accesso non riuscito: riprova.') : null;
