/**
 * All'avvio del server di Next: con il bot Telegram vero (`HQ_MODE=simulated` e `HQ_TELEGRAM=real`) il runtime parte
 * subito, così il long polling riceve i messaggi anche se nessuno ha ancora aperto l'app. Negli altri casi non fa nulla
 * (il runtime parte alla prima richiesta, come prima).
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  if (process.env.HQ_MODE !== 'simulated' || process.env.HQ_TELEGRAM?.trim().toLowerCase() !== 'real') return;
  const { loadBackend } = await import('./server-loader.ts');
  void (await loadBackend()).warmUp();
}
