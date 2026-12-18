import { SocialPlan, SocialPlanVersion } from '../contracts/social.ts';
import { DEMO_USER_IDS, PILOT_CLIENT_ID, WORKSPACE_IDS } from '../defaults/ids.ts';
import { fid, fx, T } from './helpers.ts';

const WS = WORKSPACE_IDS.salesProcess;

export const socialPlans = [
  fx(SocialPlan, {
    id: fid('social:plan:2027-01'),
    workspaceId: WS,
    clientId: PILOT_CLIENT_ID,
    period: '2027-01',
    status: 'client_review',
    currentVersion: 1,
    internalApprovedBy: DEMO_USER_IDS.socio,
    internalApprovedAt: T.midMorning,
    clientDecisionRecordedBy: null,
    clientDecisionAt: null,
    clientNotes: null,
    contentApprovedBy: null,
    contentApprovedAt: null,
    driveLink: {
      fileId: '1DemoFilePiano0000000',
      name: '2026-12-18_wanda-maximoff_Piano editoriale 2027-01',
      url: 'https://docs.google.com/document/d/1DemoFilePiano0000000/edit',
      mimeType: 'application/vnd.google-apps.document',
      logicalPath: '04_Social/Piani editoriali/2027-01',
    },
    createdAt: T.morning,
    updatedAt: T.midMorning,
  }),
];

export const socialPlanVersions = [
  fx(SocialPlanVersion, {
    id: fid('social:version:2027-01:1'),
    workspaceId: WS,
    planId: fid('social:plan:2027-01'),
    version: 1,
    items: [
      {
        ref: 'p01',
        date: '2027-01-04',
        time: '18:30',
        channels: ['instagram', 'facebook'],
        format: 'carousel',
        theme: 'Buoni propositi realistici',
        copy: '5 obiettivi che puoi davvero mantenere a gennaio…',
        visualBrief: 'Carosello 5 slide, palette del brand, foto della sala pesi.',
      },
      {
        ref: 'p02',
        date: '2027-01-07',
        channels: ['instagram'],
        format: 'reel',
        theme: 'Dietro le quinte del corso di pilates',
        copy: 'Una lezione in 30 secondi.',
        visualBrief: 'Riprese verticali in sala corsi.',
        reelConcept: 'Time-lapse della lezione con 3 esercizi in sovrimpressione.',
      },
    ],
    clientFeedback: null,
    createdByAgent: 'wanda-maximoff',
    createdBy: null,
    createdAt: T.morning,
  }),
];
