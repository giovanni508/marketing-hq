import { describe, expect, it } from 'vitest';
import * as F from '../src/fixtures/index.ts';
import { AGENT_CATALOG, DEMO_USER_IDS, PILOT_CLIENT_ID } from '../src/index.ts';

describe('Fixture', () => {
  it('si caricano (ogni fixture è validata dal suo schema al caricamento)', () => {
    expect(F.workspaces).toHaveLength(2);
    expect(F.members).toHaveLength(5);
    expect(F.pilotClient.name).toBe('Palestra Demo Pilota');
    expect(F.drafts.map((d) => d.status).sort()).toEqual([
      'approved',
      'edited',
      'executed',
      'pending',
      'pending',
      'rejected',
    ]);
    expect(F.jobs.map((j) => j.status).sort()).toEqual([
      'claimed',
      'failed',
      'queued',
      'running',
      'succeeded',
    ]);
    expect(F.connectorStatuses.map((c) => c.light)).toEqual(
      expect.arrayContaining(['green', 'yellow', 'grey']),
    );
  });

  it('riferimenti incrociati coerenti', () => {
    const slugs = new Set(AGENT_CATALOG.map((a) => a.slug));
    const runIds = new Set(F.runs.map((r) => r.id));
    const deviceIds = new Set(F.devices.map((d) => d.id));
    const enabled = new Set(F.clientAgentToggles.filter((t) => t.enabled).map((t) => t.agentSlug));
    for (const r of F.runs) {
      expect(slugs.has(r.agentSlug)).toBe(true);
      if (r.deviceId) expect(deviceIds.has(r.deviceId)).toBe(true);
      if (r.clientId === PILOT_CLIENT_ID) expect(enabled.has(r.agentSlug), r.agentSlug).toBe(true);
    }
    for (const d of F.drafts) {
      if (d.runId) expect(runIds.has(d.runId)).toBe(true);
      expect(d.requiresCapo).toBe(d.level === 'spend' || d.isPublication);
    }
    for (const j of F.jobs) if (j.claimedBy) expect(deviceIds.has(j.claimedBy)).toBe(true);
    expect(F.clientAgentToggles).toHaveLength(19);
    expect(F.members.filter((m) => m.userId === DEMO_USER_IDS.giovanni).every((m) => m.role === 'capo')).toBe(
      true,
    );
  });
});
