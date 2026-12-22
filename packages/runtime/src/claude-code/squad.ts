/**
 * Chiudere la squadra di «Passa a Claude Code» (decisione 518): si fermano e si tolgono dal pannello solo le sessioni
 * aperte dallo script, mai le altre della persona. Lo fanno sia il servizio (la persona ha chiuso dalla web) sia
 * l'apertura di una sessione nuova, che prima aspetta la fine della chiusura di quella vecchia.
 */
import type { BridgeFiles } from './files.ts';

/** Quante insieme: ognuna è un avvio di `claude`. */
const TOGETHER = 3;
const closing = new Map<string, Promise<void>>();

/**
 * Ferma le sessioni aperte dallo script. Chi chiama mentre una chiusura è in corso aspetta la fine di tutte. Gli id
 * passano prima in `da-fermare/`: se il computer si riavvia a metà, riprende da lì.
 */
export function stopSquad(
  files: BridgeFiles,
  stopSession: (claudeId: string) => Promise<void>,
  log: (line: string) => void,
  options: { includeStarted?: boolean } = {},
): Promise<void> {
  if (options.includeStarted !== false) files.takeStarted();
  const run = async () => {
    const tried = new Set<string>();
    for (;;) {
      const ids = files.stopping().filter((id) => !tried.has(id));
      if (ids.length === 0) return;
      await Promise.all(
        ids.slice(0, TOGETHER).map(async (id) => {
          tried.add(id);
          try {
            await stopSession(id);
          } catch (e) {
            log(`sessione ${id} non fermata: ${(e as Error).message}`);
          }
          files.forgetStopping(id);
        }),
      );
    }
  };
  const mine = (closing.get(files.dir) ?? Promise.resolve()).then(run, run);
  closing.set(files.dir, mine);
  const forget = () => {
    if (closing.get(files.dir) === mine) closing.delete(files.dir);
  };
  mine.then(forget, forget);
  return mine;
}
