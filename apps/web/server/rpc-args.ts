import {
  ChatChannelKey,
  ClientDetailsPatch,
  ClientImportSource,
  ClientProfilePatch,
  ClientResearchReview,
  DiscoveryHints,
  DriveClientId,
  DriveClientSecret,
  Eur,
  ExpectedAgencyAccount,
  FolderTemplate,
  Id,
  IsoDateTime,
  JsonObject,
  JsonValue,
  LessonStatus,
  MemberRole,
  MemoryScope,
  NewClientAccount,
  NewClientInput,
  NewWorkspaceInput,
  RESEARCH_HINT_MAX,
  ResearchScope,
  SALARY_MAX_EUR,
  STYLE_EXAMPLE_KINDS,
  STYLE_LIMITS,
  TelegramGroupNotify,
  TelegramId,
  TimeOfDay,
} from '@hq/core';
import { z } from 'zod';
import { DataError } from '../src/data/types.ts';

/**
 * Argomenti dei metodi che il browser può chiamare (`POST /api/hq/rpc`): una tupla Zod per metodo, la stessa
 * forma di `DataSource`. Ciò che arriva dal browser è dato non fidato: si valida prima di toccare il DataStore,
 * così un argomento malformato è un `invalid` (400) e non un errore interno, e nessun campo in più arriva allo store.
 */
const Slug = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/, 'slug non valido');
const Name = z.string().min(1).max(120);
/** Una run vera (uuid) oppure un lancio ancora in coda (`job_<uuid>`). */
const RunRef = z.union([Id, z.string().regex(/^job_[0-9a-f-]{36}$/i, 'id della run non valido')]);
const Text = (max: number) => z.string().max(max);
/** Nuovo esempio di stile (decisione 431): i controlli veri (URL pubblico, tetti) li rifà il DB. */
const NewStyleExample = z.object({
  kind: z.enum(STYLE_EXAMPLE_KINDS),
  title: Text(STYLE_LIMITS.maxTitle).min(1),
  note: Text(STYLE_LIMITS.maxNote).nullish(),
  source: z.discriminatedUnion('type', [
    z.object({ type: z.literal('link'), url: Text(STYLE_LIMITS.maxUrl).min(1) }),
    z.object({ type: z.literal('testo'), content: Text(STYLE_LIMITS.maxContentChars).min(1) }),
    z.object({
      type: z.literal('file'),
      fileName: Text(200).min(1),
      mimeType: Text(120),
      size: z.number().int().min(0).max(STYLE_LIMITS.maxFileBytes),
      content: Text(STYLE_LIMITS.maxContentChars).nullish(),
    }),
  ]),
});

const SettingsPatch = z
  .object({
    monthlySpendCapEur: Eur,
    preferredDeviceId: Id.nullable(),
    folderTemplate: FolderTemplate,
    expectedAgencyAccounts: z.record(z.string(), ExpectedAgencyAccount),
    timezone: Text(64).min(1),
    driveRootFolderId: z.string().min(1).max(200).nullable(),
    briefingTime: TimeOfDay,
    /** Risposte tra agenti in chat (contratti 1.5): lo cambia solo il Capo, come le altre impostazioni. */
    chatAgentReplies: z.boolean(),
    /** Di chi è la casella Gmail che leggono gli agenti di posta (Nina): lo indica solo il Capo. */
    mailboxOwnerUserId: Id.nullable(),
    /** Stipendi finti degli agenti e costo di Claude, per il risparmio del mese (decisione 583): solo il Capo. */
    agentSalaries: z
      .record(Slug, z.number().min(0).max(SALARY_MAX_EUR))
      .refine((r) => Object.keys(r).length <= 100, 'Troppi stipendi.'),
    claudeMonthlyEur: Eur.nullable(),
  })
  // niente default: una patch contiene solo i campi che cambia
  .partial();

/** Il costo che la persona ha visto e conferma: non un semplice «sì», così si confronta con quello di adesso. */
const SeenMessageCost = z.object({
  segments: z.number().int().min(1).max(10_000),
  eur: z.number().min(0).nullable(),
  unverified: z.boolean().optional(),
});
const DraftDecision = z.discriminatedUnion('action', [
  z.object({ action: z.literal('approve'), confirmCost: SeenMessageCost.optional() }),
  z.object({ action: z.literal('reject'), reason: Text(4000) }),
  z.object({ action: z.literal('edit'), payload: JsonValue, confirmCost: SeenMessageCost.optional() }),
]);

/** Contenuto di una bozza salvata a mano: un valore JSON, con un tetto alla dimensione. */
const DraftPayload = JsonValue.refine((v) => JSON.stringify(v).length <= 200_000, 'contenuto troppo grande');

export const RPC_ARGS = {
  getSession: z.tuple([]),
  signIn: z.tuple([
    z.object({ method: z.enum(['magic-link', 'google']), email: z.string().min(3).max(320) }),
  ]),
  listMemberships: z.tuple([]),
  // agenzie (B9): solo il super admin (le RPC del DB ricontrollano auth.uid())
  listAgencies: z.tuple([]),
  createAgency: z.tuple([
    z.object({
      name: Text(80).min(1),
      slug: Text(40).optional(),
      capoEmail: Text(254).optional(),
      capoName: Text(80).optional(),
    }),
  ]),
  setAgencyStatus: z.tuple([Id, z.enum(['active', 'suspended']), Text(300).nullable()]),
  joinAgency: z.tuple([Id, MemberRole]),
  leaveAgency: z.tuple([Id]),
  listPlatformAudit: z.tuple([]),
  listSuspendedAgencies: z.tuple([]),
  listMyInvites: z.tuple([]),
  acceptInvite: z.tuple([Id]),
  declineInvite: z.tuple([Id]),
  setPresence: z.tuple([Id, z.object({ clientId: Id.nullable(), view: Text(200) })]),
  getCave: z.tuple([Id, Id.nullable()]),
  getDictationStatus: z.tuple([Id]),
  startDictation: z.tuple([
    Id,
    z.object({
      // fino a 2 MB di audio in base64 (limite ricontrollato sui byte decodificati, in `checkDictationAudio`)
      audioBase64: z.string().min(16).max(2_800_000),
      mimeType: Text(64),
      seconds: z.number().min(0).max(130),
    }),
  ]),
  pollDictation: z.tuple([Id, Id]),
  cancelDictation: z.tuple([Id, Id]),
  orderToFury: z.tuple([Id, z.object({ text: Text(4000).min(1), clientId: Id.nullable() })]),
  getMyRole: z.tuple([Id]),
  listClients: z.tuple([Id]),
  listSectors: z.tuple([Id]),
  getClientDetail: z.tuple([Id, Slug]),
  setClientAgent: z.tuple([Id, Id, Slug, z.boolean()]),
  setClientAutomation: z.tuple([Id, Id, Slug, Name, z.boolean()]),
  linkDriveFolder: z.tuple([Id, Id, Text(2000)]),
  createDriveStructure: z.tuple([Id, Id]),
  // "Nuovo cliente" (decisione 276): i campi del contratto, senza il workspace (è il primo argomento)
  createClient: z.tuple([
    Id,
    NewClientInput.omit({ workspaceId: true }).extend({ profile: ClientProfilePatch.optional() }),
  ]),
  getClientProfile: z.tuple([Id, Id]),
  updateClientProfile: z.tuple([Id, Id, ClientProfilePatch]),
  updateClient: z.tuple([Id, Id, ClientDetailsPatch]),
  // rilevamento degli account GHL e Meta (decisioni 390-397)
  startAccountDiscovery: z.tuple([Id, z.object({ clientId: Id.nullable(), hints: DiscoveryHints })]),
  getAccountDiscovery: z.tuple([Id, Id]),
  cancelAccountDiscovery: z.tuple([Id, Id]),
  // account del pianificatore social e utente dei post (decisione 563)
  startSocialAccountSearch: z.tuple([Id, Id]),
  getSocialAccountSearch: z.tuple([Id, Id]),
  linkClientAccount: z.tuple([Id, Id, NewClientAccount]),
  // ricerca attiva del cliente sul web e in GoHighLevel (decisione 582)
  startClientResearch: z.tuple([
    Id,
    Id,
    z.object({ scope: ResearchScope.optional(), hint: Text(RESEARCH_HINT_MAX).nullish() }).optional(),
  ]),
  getClientResearch: z.tuple([Id, Id]),
  cancelClientResearch: z.tuple([Id, Id]),
  confirmClientResearch: z.tuple([Id, Id, ClientResearchReview]),
  // il social del mese (decisioni 564 e 566)
  getSocialMonths: z.tuple([Id, Id]),
  listSocialPlans: z.tuple([Id]),
  recordClientDecision: z.tuple([
    Id,
    Id,
    z.discriminatedUnion('answer', [
      z.object({ answer: z.literal('yes') }),
      z.object({ answer: z.literal('changes'), notes: Text(4000) }),
    ]),
  ]),
  startSocialPlan: z.tuple([Id, Id, z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/)]),
  listSocialReplies: z.tuple([Id]),
  prepareSocialMonth: z.tuple([Id, Id]),
  changeSocialPost: z.tuple([
    Id,
    Id,
    z.string().min(1).max(200),
    z.object({
      at: IsoDateTime.optional(),
      fileIds: z.array(z.string().min(1).max(200)).min(1).max(10).optional(),
    }),
  ]),
  confirmSocialPosts: z.tuple([Id, Id, z.array(Id).min(1).max(100), z.boolean()]),
  listSocialFiles: z.tuple([Id, Id]),
  // «Passa a Claude Code» (decisioni 510-514)
  startClaudeCode: z.tuple([Id, z.object({ clientId: Id.nullable() })]),
  getClaudeCode: z.tuple([Id]),
  listClaudeCodeEvents: z.tuple([
    Id,
    Id,
    z.object({ afterSeq: z.number().int().min(-1).optional() }).optional(),
  ]),
  closeClaudeCode: z.tuple([Id, Id]),
  // account Claude del computer e indirizzi "Autorizza" (decisioni 401-408); il codice è breve e senza spazi (ricontrollato dal DB)
  startClaudeAccountSwitch: z.tuple([Id]),
  getClaudeAccountSwitch: z.tuple([Id]),
  submitClaudeLoginCode: z.tuple([Id, Id, z.string().min(6).max(400)]),
  cancelClaudeAccountSwitch: z.tuple([Id, Id]),
  listConnectorAuthLinks: z.tuple([Id]),
  getAgentDetail: z.tuple([Id, Slug, Id.nullable()]),
  saveAgentOptions: z.tuple([Id, Slug, JsonObject, Id.nullish()]),
  setAutomationEnabled: z.tuple([Id, Id, Slug, Name, z.boolean()]),
  launchAgent: z.tuple([
    Id,
    z.object({
      agentSlug: Slug,
      clientId: Id.nullable(),
      automationId: Name.optional(),
      instructions: Text(4000).optional(),
      month: z
        .string()
        .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
        .optional(),
      sourceDraftId: Id.nullable().optional(),
    }),
  ]),
  listDrafts: z.tuple([Id]),
  decideDraft: z.tuple([Id, Id, DraftDecision]),
  markDraftDone: z.tuple([Id, Id]),
  // SMS: riprovando si conferma di nuovo il costo visto, come all'approvazione
  retryDraft: z.tuple([Id, Id, SeenMessageCost.nullish()]),
  confirmDraftOutcome: z.tuple([Id, Id, z.enum(['executed', 'not_executed'])]),
  getPlanRun: z.tuple([Id, Id]),
  getDraftFiles: z.tuple([Id, Id]),
  listPlanRuns: z.tuple([Id]),
  // il servizio ne legge al massimo 40
  listRunEventsOf: z.tuple([Id, z.array(RunRef).max(200)]),
  startPlan: z.tuple([Id, Id]),
  stopPlan: z.tuple([Id, Id]),
  resumePlan: z.tuple([Id, Id, z.number().int().min(0).max(99), Text(1000).nullish()]),
  voteDraft: z.tuple([Id, Id, z.number().int().min(1).max(5)]),
  lockDraft: z.tuple([Id, Id, z.boolean()]),
  // al massimo 200 bozze e 100 run per chiamata: gli stessi tetti di `delete_drafts` e `hide_runs`
  deleteDrafts: z.tuple([Id, z.array(Id).min(1).max(200)]),
  // `expectedUpdatedAt`: una data ISO (quella della bozza aperta), non testo libero passato al database
  updateDraftPayload: z.tuple([Id, Id, DraftPayload, IsoDateTime.nullish()]),
  listChatChannels: z.tuple([Id]),
  listChatMessages: z.tuple([
    Id,
    ChatChannelKey,
    z.object({ beforeId: Id.nullish(), limit: z.number().int().min(1).max(100).nullish() }).nullish(),
  ]),
  getChatReplyState: z.tuple([Id, ChatChannelKey]),
  postChatMessage: z.tuple([Id, ChatChannelKey, Text(4000), z.object({ replyTo: Id.nullish() }).nullish()]),
  markChatRead: z.tuple([Id, ChatChannelKey, Id.nullish()]),
  listRuns: z.tuple([Id]),
  getRun: z.tuple([Id, RunRef]),
  listRunEvents: z.tuple([Id, RunRef]),
  stopRun: z.tuple([Id, RunRef]),
  removeRuns: z.tuple([Id, z.array(RunRef).min(1).max(100)]),
  stopAllRuns: z.tuple([Id, z.object({ clientId: Id.nullish() }).nullish()]),
  listConnectors: z.tuple([Id]),
  testConnector: z.tuple([Id, Slug]),
  refreshMyConnectors: z.tuple([Id]),
  resumeMyComputers: z.tuple([Id]),
  getConnectionsMatrix: z.tuple([Id, Id.nullable()]),
  getCosts: z.tuple([Id]),
  getSavings: z.tuple([Id]),
  listHistory: z.tuple([
    Id,
    z.object({ clientId: Id.nullish(), before: z.object({ at: IsoDateTime, id: Id }).nullish() }).nullish(),
  ]),
  listMemory: z.tuple([Id, z.object({ text: Text(500).nullish(), scope: MemoryScope.nullish() }).nullish()]),
  getLearning: z.tuple([Id]),
  decideLesson: z.tuple([Id, Id, LessonStatus]),
  getTeam: z.tuple([Id]),
  inviteMember: z.tuple([Id, z.string().min(3).max(320), MemberRole, z.string().max(80).nullish()]),
  revokeInvite: z.tuple([Id, Id]),
  // nuova agenzia: la RPC controlla che chi chiama sia il gestore della piattaforma
  createWorkspace: z.tuple([NewWorkspaceInput]),
  setMemberRole: z.tuple([Id, Id, MemberRole]),
  setAssignments: z.tuple([Id, Id, z.array(Id).max(1000)]),
  updateSettings: z.tuple([Id, SettingsPatch]),
  getAutomations: z.tuple([Id]),
  setAutomations: z.tuple([Id, z.boolean()]),
  setClientPlans: z.tuple([Id, z.boolean()]),
  // Google Drive dell'agenzia (decisioni 364-371): i messaggi di errore di Zod non ripetono mai il valore ricevuto
  getDriveClient: z.tuple([Id]),
  setDriveClient: z.tuple([Id, z.object({ clientId: DriveClientId, clientSecret: DriveClientSecret })]),
  clearDriveClient: z.tuple([Id]),
  // Bot Telegram (docs/TELEGRAM.md): collegamenti, gruppi e telefono simulato
  getMyTelegramLink: z.tuple([Id]),
  createTelegramUserCode: z.tuple([Id]),
  unlinkMyTelegram: z.tuple([Id]),
  listTelegramLinks: z.tuple([Id]),
  unlinkTelegramMember: z.tuple([Id, Id]),
  createTelegramGroupCode: z.tuple([Id, Id]),
  listTelegramGroups: z.tuple([Id, Id.nullish()]),
  unlinkTelegramGroup: z.tuple([Id, Id]),
  updateTelegramGroup: z.tuple([
    Id,
    Id,
    z.object({
      notify: TelegramGroupNotify.optional(),
      ordersPerHour: z.number().int().min(1).max(60).optional(),
    }),
  ]),
  getTelegramPhone: z.tuple([Id, Id.nullish()]),
  simulateTelegramNewGroup: z.tuple([Id, z.object({ title: Name, forum: z.boolean().optional() })]),
  simulateTelegramSend: z.tuple([
    Id,
    z.union([
      z.object({
        chatId: TelegramId,
        threadId: z.number().int().positive().nullish(),
        text: Text(4096).min(1),
        replyToMessageId: z.number().int().positive().nullish(),
        forwarded: z.boolean().optional(),
      }),
      z.object({
        chatId: TelegramId,
        threadId: z.number().int().positive().nullish(),
        voice: z.object({ seconds: z.number().int().min(1).max(3600), transcript: Text(4000) }),
        forwarded: z.boolean().optional(),
      }),
    ]),
    Id.nullish(),
  ]),
  simulateTelegramPress: z.tuple([
    Id,
    z.object({ chatId: TelegramId, messageId: z.number().int().positive(), callbackData: Text(64).min(1) }),
    Id.nullish(),
  ]),
  // Storico dei clienti e sezione Skill (docs/IMPORT-E-CONNETTORI.md)
  getClientHistory: z.tuple([Id, Id]),
  createImport: z.tuple([
    Id,
    Id,
    z.object({ title: Name, sources: z.array(ClientImportSource).min(1).max(5) }),
  ]),
  uploadImportFile: z.tuple([
    Id,
    Id,
    z.object({ name: Text(200).min(1), mimeType: Text(120), base64: z.string().max(2_900_000) }),
  ]),
  startImport: z.tuple([Id, Id]),
  cancelImport: z.tuple([Id, Id]),
  purgeImport: z.tuple([Id, Id]),
  listSkills: z.tuple([Id]),
  // «Stile e lavori già fatti» (decisioni 431-438)
  getClientStyle: z.tuple([Id, Id]),
  addStyleExample: z.tuple([Id, Id, NewStyleExample]),
  uploadStyleFile: z.tuple([
    Id,
    Id,
    z.object({ name: Text(200).min(1), mimeType: Text(120), base64: z.string().max(2_900_000) }),
  ]),
  removeStyleExample: z.tuple([Id, Id]),
  startStyleGuide: z.tuple([Id, Id, z.object({ readGhl: z.boolean() })]),
  cancelStyleGuide: z.tuple([Id, Id]),
} as const satisfies Record<string, z.ZodTuple>;

export type RpcMethod = keyof typeof RPC_ARGS;
export const RPC_METHODS = Object.keys(RPC_ARGS) as RpcMethod[];

export const isRpcMethod = (m: string): m is RpcMethod => Object.hasOwn(RPC_ARGS, m);

/** Valida gli argomenti di un metodo; restituisce quelli ripuliti (campi sconosciuti tolti). */
export function parseRpcArgs(method: RpcMethod, args: unknown): unknown[] {
  const r = RPC_ARGS[method].safeParse(args);
  if (!r.success) {
    const first = r.error.issues[0];
    const where = first?.path.length ? ` (argomento ${first.path.join('.')})` : '';
    throw new DataError(
      'invalid',
      `Richiesta non valida per ${method}${where}: ${first?.message ?? 'formato errato'}.`,
    );
  }
  return r.data as unknown[];
}
