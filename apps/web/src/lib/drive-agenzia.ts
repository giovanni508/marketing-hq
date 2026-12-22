/**
 * Google Drive per agenzia (decisioni 364-371): logica pura della scheda nelle Impostazioni, della spia in "Collega
 * Claude" e dei messaggi. Il client Google "App desktop" lo configura il Capo; qui non entra mai il secret salvato.
 */
import { DriveClientId, DriveClientSecret } from '@hq/core/browser';
import type { Light } from '../data/types.ts';
import { parseAgenziaSlug } from './collega-comando.ts';

/** Dove si lancia il comando di collegamento (la cartella in cui il comando unico ha scaricato HQ Lab). */
export const DRIVE_LOGIN_FOLDER = '%USERPROFILE%\\hq-lab';

/** Il comando esatto per collegare Drive di un'agenzia; null se lo slug non è ben formato. */
export function driveLoginCommand(slug: string | null | undefined): string | null {
  const s = parseAgenziaSlug(slug);
  return s ? `pnpm hq:computer drive login --agenzia ${s}` : null;
}

export const GOOGLE_CLOUD_CONSOLE_URL = 'https://console.cloud.google.com/';

/** La mini-guida per il Capo: un progetto "Interno" nel Workspace dell'agenzia. */
export const DRIVE_GUIDE_STEPS: ReadonlyArray<{ title: string; body: string }> = [
  {
    title: 'Crea un progetto nel Google Cloud dell\u2019agenzia',
    body: 'Apri console.cloud.google.com con l\u2019account Google Workspace dell\u2019agenzia (quello del suo dominio, ad esempio nome@agenzia.it) e crea un progetto nuovo, ad esempio «HQ Lab». Deve stare nel Workspace dell\u2019agenzia, non in un account Gmail personale.',
  },
  {
    title: 'Abilita la Google Drive API',
    body: 'Menu «API e servizi», poi «Libreria»: cerca «Google Drive API» e premi «Abilita». È gratuita.',
  },
  {
    title: 'Schermata di consenso: tipo «Interno»',
    body: 'Menu «API e servizi», «Schermata consenso OAuth» (o «Google Auth Platform»): scegli come tipo di utente «Interno», scrivi il nome «HQ Lab» e la tua email, salva. «Interno» vuol dire che entrano solo le persone del Workspace: non serve nessuna verifica di Google e il collegamento non scade dopo 7 giorni.',
  },
  {
    title: 'Crea il client «App desktop»',
    body: 'Menu «Credenziali», «Crea credenziali», «ID client OAuth»: come tipo di applicazione scegli «App desktop», dagli un nome e premi «Crea». Google ti mostra l\u2019ID client e il client secret.',
  },
  {
    title: 'Incolla ID client e client secret qui sotto',
    body: 'L\u2019ID finisce con .apps.googleusercontent.com, il secret comincia con GOCSPX-. Poi ognuno della squadra collega il proprio Drive dal suo computer (pagina «Collega Claude»).',
  },
];

/** Controllo veloce nel browser, prima di mandare al server (che ricontrolla di nuovo e poi il DB). */
export function validateDriveClientForm(
  clientId: string,
  clientSecret: string,
): { clientId?: string; clientSecret?: string } {
  const out: { clientId?: string; clientSecret?: string } = {};
  if (!DriveClientId.safeParse(clientId).success)
    out.clientId = 'L\u2019ID client finisce con .apps.googleusercontent.com.';
  if (!DriveClientSecret.safeParse(clientSecret).success)
    out.clientSecret = 'Il client secret comincia con GOCSPX- (lo trovi nelle credenziali di Google Cloud).';
  return out;
}

// ------------------------------------------------------------------ spia per agenzia in "Collega Claude"

export type DriveLinkKind =
  /** Il client c'è e il mio Drive è collegato (spia verde). */
  | 'linked'
  /** Il client c'è ma io non l'ho collegato (o è scaduto): serve il comando. */
  | 'to_link'
  /** Il Capo non ha configurato Google Drive dell'agenzia. */
  | 'not_configured';

export interface DriveAgencyRow {
  workspaceId: string;
  name: string;
  slug: string;
  kind: DriveLinkKind;
  light: Light;
  label: string;
  detail: string;
  /** Il comando da lanciare (solo quando c'è da collegare). */
  command: string | null;
  /** Manca la configurazione e il Capo sono io: tocca a me. */
  yours: boolean;
}

/**
 * Stato di Drive di una agenzia per la persona: `configured` viene dalla scheda delle Impostazioni (tutti i membri la
 * leggono), `light` dalla spia `google-drive` della persona nella matrice delle connessioni (scritta dal suo computer).
 * `configured = null`: l'agenzia non ha risposto.
 */
export function driveAgencyRow(input: {
  workspaceId: string;
  name: string;
  slug: string;
  configured: boolean | null;
  light: Light | null;
  /** Il Capo di questa agenzia sono io. */
  capo?: boolean;
}): DriveAgencyRow {
  const base = { workspaceId: input.workspaceId, name: input.name, slug: input.slug, yours: false };
  if (input.configured === false && input.capo)
    return {
      ...base,
      yours: true,
      kind: 'not_configured',
      light: 'grey',
      label: 'Da configurare',
      detail: 'Lo configuri tu, una volta per tutta l\u2019agenzia, dalla pagina Team, scheda Agenzia.',
      command: null,
    };
  if (input.configured === false)
    return {
      ...base,
      kind: 'not_configured',
      light: 'grey',
      label: 'Il Capo non l\u2019ha configurato',
      detail: 'Il Capo deve configurare Google Drive dell\u2019agenzia nella pagina Team, scheda Agenzia.',
      command: null,
    };
  if (input.configured === true && input.light === 'green')
    return {
      ...base,
      kind: 'linked',
      light: 'green',
      label: 'Collegato',
      detail: 'Il tuo Google Drive è collegato per questa agenzia.',
      command: null,
    };
  const expired = input.light === 'yellow';
  return {
    ...base,
    kind: 'to_link',
    light: expired ? 'yellow' : 'grey',
    label: expired ? 'Da ricollegare' : 'Da collegare',
    detail: expired
      ? 'L\u2019accesso a Google è scaduto: collega di nuovo Drive con il comando qui sotto.'
      : 'Collega il tuo Google Drive per questa agenzia con il comando qui sotto.',
    command: driveLoginCommand(input.slug),
  };
}
