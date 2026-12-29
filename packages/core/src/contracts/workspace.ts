import { z } from 'zod';
import { Eur, HexColor, Id, IsoDateTime, MemberRole, Slug, TimeOfDay } from './common.ts';
import { FolderTemplate } from './drive.ts';

/** Spazio separato: "Giovanni" (progetti personali) o "Sales Process" (agenzia). */
export const Workspace = z.object({
  id: Id,
  slug: Slug,
  name: z.string().min(1),
  createdAt: IsoDateTime,
});
export type Workspace = z.infer<typeof Workspace>;

/** Persona in un workspace. Una persona (userId) può stare in più workspace con ruoli diversi. */
export const Member = z.object({
  id: Id,
  workspaceId: Id,
  userId: Id,
  role: MemberRole,
  displayName: z.string().min(1),
  email: z.email(),
  avatarColor: HexColor.nullable(),
  createdAt: IsoDateTime,
});
export type Member = z.infer<typeof Member>;

/** Chi segue quale cliente (per Manager e Operatore limita le scritture). */
export const ClientAssignment = z.object({
  workspaceId: Id,
  clientId: Id,
  userId: Id,
  createdAt: IsoDateTime,
});
export type ClientAssignment = z.infer<typeof ClientAssignment>;

/** Account "dell'agenzia" atteso per un servizio (spia gialla se la persona ne collega un altro). */
export const ExpectedAgencyAccount = z.object({
  label: z.string().min(1),
  email: z.email().optional(),
});

/** Impostazioni del workspace (tabella `workspace_settings`). */
export const WorkspaceSettings = z.object({
  workspaceId: Id,
  /** Tetto mensile delle generazioni a consumo. 0 = ogni generazione chiede conferma. */
  monthlySpendCapEur: Eur.default(0),
  /** Computer che esegue di preferenza i job programmati (se online). */
  preferredDeviceId: Id.nullable().default(null),
  folderTemplate: FolderTemplate,
  /** Chiave = id del connettore (es. "muapi", "higgsfield", "elevenlabs"). */
  expectedAgencyAccounts: z.record(z.string(), ExpectedAgencyAccount).default({}),
  timezone: z.string().default('Europe/Rome'),
  /**
   * Cartella Drive del workspace (id): ci vanno gli output che non riguardano un solo cliente, come i briefing
   * su più clienti di Charles Xavier. Null o assente = non collegata (il report resta solo in HQ).
   */
  driveRootFolderId: z.string().min(1).nullable().optional(),
  /**
   * Persona proprietaria della casella Gmail che gli agenti leggono (contratti 1.4, decisione 130): il triage di
   * Nina (#57) e ogni job che richiede Gmail girano solo sui computer di questa persona, e una run legge Gmail solo
   * sul computer di questa persona. Null o assente = nessuna casella collegata: quei job non si mettono in coda.
   * La imposta il Capo; deve essere un membro del workspace che opera (non Viewer).
   */
  mailboxOwnerUserId: Id.nullable().optional(),
  briefingTime: TimeOfDay.default('08:00'),
  /**
   * Risposte tra agenti in chat (contratti 1.5): un agente menzionato in un passaggio di consegne o in una domanda di
   * un altro agente risponde una volta, con il modello leggero e senza strumenti. Acceso di default; lo cambia il Capo.
   */
  chatAgentReplies: z.boolean().default(true),
  /** Tetto di risposte all'ora per il workspace (default 20, 0 = nessuna). */
  chatRepliesPerHour: z.number().int().min(0).max(500).default(20),
  /** Tetto di risposte ai messaggi di una stessa run (default 3, 0 = nessuna). */
  chatRepliesPerRun: z.number().int().min(0).max(20).default(3),
  /**
   * Da quando i lavori a orario e quelli legati a un evento partono da soli (contratti 1.13, decisione 551). Null o
   * assente = spenti: lavora solo chi viene lanciato. È una data, non un sì o no: gli orari passati prima
   * dell'accensione non si recuperano. Il seguito di una bozza approvata parte sempre. Lo cambia il Capo.
   */
  automationsOnSince: IsoDateTime.nullable().optional(),
  /**
   * Sole tiene pronto da sola il piano editoriale di ogni cliente (contratti 1.17, decisione 585): quello del mese e, dal
   * giorno 20, quello del mese dopo. Resta una bozza da approvare. Non dipende da `automationsOnSince`. Lo cambia il Capo.
   */
  clientPlans: z.boolean().default(true),
  /**
   * Stipendi finti degli agenti in euro al mese (contratti 1.16, decisione 583), per slug: solo quelli cambiati dal
   * Capo, gli altri restano quelli di partenza (`SENIOR_SALARIES`). Servono a calcolare il risparmio del mese.
   */
  agentSalaries: z.record(z.string(), z.number().min(0).max(50_000)).default({}),
  /** Quanto paga l'agenzia al mese per gli abbonamenti Claude (contratti 1.16). Null = non indicato. */
  claudeMonthlyEur: Eur.nullable().default(null),
  updatedAt: IsoDateTime,
});
export type WorkspaceSettings = z.infer<typeof WorkspaceSettings>;

/** Computer del team su cui gira l'app (una riga per persona e workspace). */
export const Device = z.object({
  id: Id,
  workspaceId: Id,
  userId: Id,
  /** Identificativo stabile della macchina, uguale tra workspace e profili. */
  machineId: z.string().min(1),
  name: z.string().min(1),
  platform: z.enum(['windows', 'macos', 'linux']),
  appVersion: z.string(),
  /** Connettori funzionanti su questo computer (servono al claim dei job). */
  capabilities: z.array(z.string()),
  lastSeenAt: IsoDateTime,
  /** È finito il limite di Claude: fino a quest'ora il computer non prende lavori di Claude (null = nessuna pausa). */
  pausedUntil: IsoDateTime.nullable().default(null),
  createdAt: IsoDateTime,
});
export type Device = z.infer<typeof Device>;

/** Presenza in tempo reale ("Filippo sta guardando", "Michele sta modificando"). */
export const Presence = z.object({
  workspaceId: Id,
  userId: Id,
  deviceId: Id.nullable(),
  clientId: Id.nullable(),
  /** Schermata aperta, es. "caverna", "cliente", "approvazioni". */
  view: z.string().nullable(),
  /** Bozza in modifica: lock morbido. */
  editingDraftId: Id.nullable(),
  lastSeenAt: IsoDateTime,
});
export type Presence = z.infer<typeof Presence>;

/** Una presenza è considerata online se aggiornata negli ultimi N secondi. */
export const PRESENCE_ONLINE_SECONDS = 60;

// ---------------------------------------------------------------------------
// Primo accesso e inviti (contratti 1.8, docs/PRODUZIONE.md §2, migrazione 20261220000400)
// ---------------------------------------------------------------------------

/**
 * Catalogo con cui nasce un workspace: righe `agents`, tassonomia dei settori e template delle cartelle. Lo costruisce
 * il server dal codice del deploy (`buildWorkspaceCatalog` del core) e lo passa a `create_workspace`.
 */
export const WorkspaceCatalog = z.object({
  agents: z
    .array(
      z.object({
        slug: Slug,
        name: z.string().min(1),
        role: z.string().min(1),
        color: HexColor,
        station: z.string().min(1),
        phase1: z.enum(['active', 'coming_soon']),
      }),
    )
    .min(1)
    .max(200),
  sectors: z.array(z.object({ slug: Slug, name: z.string().min(1), parentSlug: Slug.nullable() })).max(500),
  folderTemplate: FolderTemplate,
});
export type WorkspaceCatalog = z.infer<typeof WorkspaceCatalog>;

/** Nuovo workspace: chi lo crea ne diventa Capo (solo un fondatore o chi è già Capo altrove). */
export const NewWorkspaceInput = z.object({
  name: z.string().trim().min(1).max(80),
  slug: Slug.max(40),
  /** Nome con cui chi crea compare nel workspace. */
  displayName: z.string().trim().min(1).max(80),
});
export type NewWorkspaceInput = z.infer<typeof NewWorkspaceInput>;

/** Invito del Capo (tabella `workspace_invites`): diventa membro chi entra con questa email verificata. */
export const WorkspaceInvite = z.object({
  id: Id,
  workspaceId: Id,
  email: z.email(),
  role: MemberRole,
  displayName: z.string().nullable(),
  invitedBy: Id.nullable(),
  createdAt: IsoDateTime,
  expiresAt: IsoDateTime,
  acceptedAt: IsoDateTime.nullable(),
  acceptedBy: Id.nullable(),
});
export type WorkspaceInvite = z.infer<typeof WorkspaceInvite>;

export const NewWorkspaceInvite = z.object({
  workspaceId: Id,
  email: z.email().max(254),
  role: MemberRole,
  displayName: z.string().trim().min(1).max(80).nullable().optional(),
});
export type NewWorkspaceInvite = z.infer<typeof NewWorkspaceInvite>;

/** Inviti validi per 14 giorni (il DB non ne accetta oltre 30). */
export const INVITE_VALID_DAYS = 14;
