import { z } from 'zod';
import { Id, IsoDate, IsoDateTime, type MemberRole, YearMonth } from './common.ts';
import { DriveLink } from './drive.ts';

/**
 * Flusso social in tre approvazioni (interna → cliente → contenuti) prima della pubblicazione.
 * Il DB (trigger `private.social_plans_guard`) rifiuta ogni transizione non elencata qui.
 */
export const SocialPlanStatus = z.enum([
  'draft',
  'internal_review',
  'internal_approved',
  'client_review',
  'client_changes_requested',
  'client_approved',
  'production',
  'content_review',
  'content_approved',
  'publishing',
  'published',
  'cancelled',
]);
export type SocialPlanStatus = z.infer<typeof SocialPlanStatus>;

export const SOCIAL_PLAN_TRANSITIONS: Readonly<Record<SocialPlanStatus, readonly SocialPlanStatus[]>> = {
  draft: ['internal_review', 'cancelled'],
  internal_review: ['internal_approved', 'draft', 'cancelled'],
  internal_approved: ['client_review', 'cancelled'],
  client_review: ['client_approved', 'client_changes_requested', 'cancelled'],
  client_changes_requested: ['internal_review', 'cancelled'],
  client_approved: ['production', 'cancelled'],
  production: ['content_review', 'cancelled'],
  content_review: ['content_approved', 'production', 'cancelled'],
  content_approved: ['publishing', 'cancelled'],
  publishing: ['published'],
  published: [],
  cancelled: [],
};

/** Ruoli ammessi per entrare in uno stato (oltre al vincolo sui clienti assegnati per il Manager). */
export const SOCIAL_PLAN_STATUS_ROLES: Readonly<Partial<Record<SocialPlanStatus, readonly MemberRole[]>>> = {
  internal_approved: ['capo', 'manager'],
  client_approved: ['capo', 'manager'],
  client_changes_requested: ['capo', 'manager'],
  production: ['capo', 'manager'],
  /** Approvare i contenuti finiti autorizza la pubblicazione: solo il Capo. */
  content_approved: ['capo'],
  cancelled: ['capo'],
};

export function canTransitionSocialPlan(from: SocialPlanStatus, to: SocialPlanStatus): boolean {
  return SOCIAL_PLAN_TRANSITIONS[from].includes(to);
}

export const SocialChannel = z.enum(['facebook', 'instagram']);
export const SocialFormat = z.enum(['post', 'carousel', 'reel', 'story']);

/** Voce del piano editoriale testuale. */
export const SocialPlanItem = z.object({
  ref: z.string().min(1),
  date: IsoDate,
  time: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
    .optional(),
  channels: z.array(SocialChannel).min(1),
  format: SocialFormat,
  theme: z.string().min(1),
  copy: z.string().min(1),
  visualBrief: z.string().default(''),
  /** Concept del reel (Kara Danvers). */
  reelConcept: z.string().optional(),
  /** Hashtag della caption, con il cancelletto (contratti 1.14). */
  hashtags: z.array(z.string()).optional(),
  /** Foto e video del cliente indicati nel piano: percorsi `drive://…` o link (contratti 1.14). */
  materials: z.array(z.string()).optional(),
  /** `client` = si usa un file del cliente, `new` = va prodotto (contratti 1.14). */
  visualSource: z.enum(['client', 'new']).optional(),
});
export type SocialPlanItem = z.infer<typeof SocialPlanItem>;

/** Piano editoriale mensile di un cliente (tabella `social_plans`). */
export const SocialPlan = z.object({
  id: Id,
  workspaceId: Id,
  clientId: Id,
  period: YearMonth,
  status: SocialPlanStatus,
  currentVersion: z.number().int().positive(),
  internalApprovedBy: Id.nullable(),
  internalApprovedAt: IsoDateTime.nullable(),
  /** Il Manager registra la decisione del cliente. */
  clientDecisionRecordedBy: Id.nullable(),
  clientDecisionAt: IsoDateTime.nullable(),
  clientNotes: z.string().nullable(),
  contentApprovedBy: Id.nullable(),
  contentApprovedAt: IsoDateTime.nullable(),
  /** Documento esportato in 04_Social/Piani editoriali/AAAA-MM. */
  driveLink: DriveLink.nullable(),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type SocialPlan = z.infer<typeof SocialPlan>;

/** Versione del piano (lo storico resta salvato). */
export const SocialPlanVersion = z.object({
  id: Id,
  workspaceId: Id,
  planId: Id,
  version: z.number().int().positive(),
  items: z.array(SocialPlanItem),
  /** Punti che il cliente ha chiesto di rivedere (Wanda rivede solo quelli). */
  clientFeedback: z.string().nullable(),
  createdByAgent: z.string().nullable(),
  createdBy: Id.nullable(),
  createdAt: IsoDateTime,
});
export type SocialPlanVersion = z.infer<typeof SocialPlanVersion>;

export const SocialPostStatus = z.enum(['scheduled', 'publishing', 'published', 'failed', 'cancelled']);

/** Post da pubblicare o pubblicato (tabella `social_posts`). Mai duplicati: `externalId` unico. */
export const SocialPost = z.object({
  id: Id,
  workspaceId: Id,
  planId: Id,
  clientId: Id,
  itemRef: z.string().min(1),
  channel: SocialChannel,
  scheduledAt: IsoDateTime,
  caption: z.string(),
  assets: z.array(DriveLink).default([]),
  status: SocialPostStatus,
  approvedBy: Id.nullable(),
  externalId: z.string().nullable(),
  publishedUrl: z.url().nullable(),
  publishedAt: IsoDateTime.nullable(),
  attempts: z.number().int().nonnegative(),
  lastError: z.string().nullable(),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type SocialPost = z.infer<typeof SocialPost>;
