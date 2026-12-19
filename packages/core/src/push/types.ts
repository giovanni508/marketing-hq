import { z } from 'zod';
import type { Id } from '../contracts/common.ts';

/**
 * Notifiche push (Web Push standard, VAPID): tipi e porte. Non fa parte dei contratti 1.x (`contracts/`): sono tipi
 * del server fidato e della UI di impostazione, senza effetto sui dati degli altri moduli.
 */

/** Cosa può far suonare il telefono. */
export const PUSH_KINDS = ['draft', 'alert', 'order', 'mention'] as const;
export type PushKind = (typeof PUSH_KINDS)[number];
export const PushKindSchema = z.enum(PUSH_KINDS);

/** Etichette per la UI (le stesse parole dell'app, mai il contenuto). */
export const PUSH_KIND_LABEL: Record<PushKind, string> = {
  draft: 'Bozza da decidere',
  alert: 'Domanda o problema segnalato da un agente',
  order: 'Ordine a Zeno finito',
  mention: 'Qualcuno mi menziona in chat',
};

/** Ora (0-23, fuso del workspace) di inizio e fine del silenzio notturno. */
const Hour = z.number().int().min(0).max(23);

/** Scelte di una persona (valgono per tutti i suoi dispositivi). Tutto acceso di default, silenzio notturno spento. */
const preferencesShape = {
  draft: z.boolean(),
  alert: z.boolean(),
  order: z.boolean(),
  mention: z.boolean(),
  quietEnabled: z.boolean(),
  quietFrom: Hour,
  quietTo: Hour,
};
export const PushPreferences = z.object({
  draft: preferencesShape.draft.default(true),
  alert: preferencesShape.alert.default(true),
  order: preferencesShape.order.default(true),
  mention: preferencesShape.mention.default(true),
  quietEnabled: preferencesShape.quietEnabled.default(false),
  quietFrom: Hour.default(22),
  quietTo: Hour.default(7),
});
export type PushPreferences = z.infer<typeof PushPreferences>;

export const DEFAULT_PUSH_PREFERENCES: PushPreferences = PushPreferences.parse({});

/** Modifica parziale delle scelte (la UI manda solo ciò che cambia). */
// senza i default: una chiave assente resta com'è (con `PushPreferences.partial()` i default la riempirebbero)
export const PushPreferencesPatch = z.object(preferencesShape).partial().strict();
export type PushPreferencesPatch = z.infer<typeof PushPreferencesPatch>;

const base64url = z
  .string()
  .min(8)
  .max(255)
  .regex(/^[A-Za-z0-9_-]+={0,2}$/, 'chiave non valida');

/** Iscrizione come la dà il browser (`PushSubscription.toJSON()`): endpoint HTTPS e chiavi in base64url. */
export const PushSubscriptionInput = z.object({
  endpoint: z
    .string()
    .max(2048)
    .refine((s) => {
      try {
        const u = new URL(s);
        return u.protocol === 'https:' && !u.username && !u.password;
      } catch {
        return false;
      }
    }, 'endpoint non valido (serve un indirizzo https)'),
  keys: z.object({ p256dh: base64url, auth: base64url }),
  /** Etichetta del dispositivo ("Chrome su Android"): solo per riconoscerlo, mai un identificativo. */
  label: z.string().max(80).optional(),
});
export type PushSubscriptionInput = z.infer<typeof PushSubscriptionInput>;

/** Iscrizione salvata (la legge il solo server fidato per spedire; la persona vede solo le proprie). */
export interface PushSubscriptionRecord {
  id: Id;
  userId: Id;
  endpoint: string;
  p256dh: string;
  auth: string;
  label: string | null;
  createdAt: string;
}

/**
 * Cosa viaggia sui server push di Google/Apple/Mozilla (cifrato, ma fuori da casa nostra): solo parole generiche,
 * il nome del cliente e un percorso interno. Mai il testo di bozze, recensioni o messaggi.
 */
export interface PushPayload {
  title: string;
  body: string;
  /** Percorso interno dell'app (validato di nuovo dal service worker). */
  url: string;
  /** Le notifiche con lo stesso tag si sostituiscono tra loro. */
  tag: string;
  /** `test`: la notifica di prova del pulsante "Prova", fuori da scelte e anti-raffica. */
  kind: PushKind | 'test';
}

export type PushSendResult =
  | { ok: true }
  /** `gone`: l'iscrizione non esiste più (404/410), va cancellata. Altri errori: si riprova alla prossima. */
  | { ok: false; gone: boolean; status?: number };

/** Porta d'invio: `web-push` in produzione, `FakePushSender` nei test. */
export interface PushSender {
  send(
    sub: Pick<PushSubscriptionRecord, 'endpoint' | 'p256dh' | 'auth'>,
    payload: PushPayload,
  ): Promise<PushSendResult>;
}

/** Membro del workspace con le assegnazioni: basta per decidere chi può vedere e decidere cosa. */
export interface PushMember {
  userId: Id;
  role: 'capo' | 'manager' | 'operatore' | 'viewer';
  assignedClientIds: readonly Id[];
}

/** Letture del server fidato (ruolo di servizio). Implementata sul DB in `@hq/db` e finta nei test. */
export interface PushDirectory {
  members(workspaceId: Id): Promise<PushMember[]>;
  clientName(workspaceId: Id, clientId: Id): Promise<string | null>;
  /** Chi ha lanciato la run (null = nessuno: run di sistema o programmata). */
  runLauncher(runId: Id): Promise<Id | null>;
  preferences(userIds: readonly Id[]): Promise<Map<Id, PushPreferences>>;
  subscriptions(userIds: readonly Id[]): Promise<PushSubscriptionRecord[]>;
  /** Cancella un'iscrizione scaduta (404/410). */
  removeSubscription(endpoint: string): Promise<void>;
}

/** Orologio e timer iniettabili (i test non aspettano). */
export interface PushClock {
  now(): number;
  /** Chiama `fn` fra `ms`; restituisce la funzione che annulla. */
  after(ms: number, fn: () => void): () => void;
}

export const systemPushClock: PushClock = {
  now: () => Date.now(),
  after(ms, fn) {
    const t = setTimeout(fn, ms);
    t.unref?.();
    return () => clearTimeout(t);
  },
};

/** Lato della persona (la sua sessione, RLS): il suo dispositivo e le sue scelte. */
export interface PushRepository {
  register(input: PushSubscriptionInput): Promise<PushSubscriptionRecord>;
  /** Cancella un'iscrizione propria; false se non c'era (o non era sua). */
  unsubscribe(endpoint: string): Promise<boolean>;
  listMine(): Promise<PushSubscriptionRecord[]>;
  getPreferences(): Promise<PushPreferences>;
  setPreferences(patch: PushPreferencesPatch): Promise<PushPreferences>;
}
