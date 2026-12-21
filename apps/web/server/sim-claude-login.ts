import type { LoginProcess } from '@hq/runtime/claude-account';

/**
 * Simulazione del cambio account Claude (HQ_MODE=simulated): al posto di `claude auth login` un processo finto che
 * stampa l'indirizzo di accesso (di prova) e la richiesta del codice; finisce con successo appena arriva un codice sullo
 * stdin, oppure da solo dopo qualche secondo (come se il browser avesse completato l'accesso). Nessun Claude Code vero.
 */
export const SIM_LOGIN_URL =
  'https://claude.ai/oauth/authorize?code=true&client_id=demo-simulato&response_type=code&state=simulato';
export const SIM_ACCOUNT = {
  email: 'nuovo.account@studio-demo.example',
  orgName: 'Studio Demo',
  plan: 'max',
} as const;
export const SIM_ACCOUNT_LABEL = 'nuovo.account@studio-demo.example · Max · Studio Demo';

export class SimLoginProcess implements LoginProcess {
  private readonly outs: Array<(c: string) => void> = [];
  private readonly exits: Array<(c: number | null) => void> = [];
  private readonly timers: ReturnType<typeof setTimeout>[] = [];
  private done = false;
  /** I codici che arrivano allo stdin non si conservano: si conta solo che ne sia arrivato uno. */
  private readonly browserDoneMs: number;
  constructor(browserDoneMs = 12_000) {
    this.browserDoneMs = browserDoneMs;
    this.timers.push(
      setTimeout(
        () =>
          this.say(
            `Opening browser to sign in…\nIf the browser didn't open, visit: ${SIM_LOGIN_URL}\nPaste code here if prompted > `,
          ),
        400,
      ),
      setTimeout(() => this.finish(0), this.browserDoneMs),
    );
  }
  onOutput(cb: (c: string) => void): void {
    this.outs.push(cb);
  }
  onExit(cb: (c: number | null) => void): void {
    this.exits.push(cb);
  }
  writeStdin(_text: string): void {
    this.timers.push(setTimeout(() => this.finish(0), 600));
  }
  kill(): void {
    this.finish(null);
  }
  private say(t: string) {
    if (!this.done) for (const cb of this.outs) cb(t);
  }
  private finish(code: number | null) {
    if (this.done) return;
    this.done = true;
    for (const t of this.timers) clearTimeout(t);
    for (const cb of this.exits) cb(code);
  }
}

