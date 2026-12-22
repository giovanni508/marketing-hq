import { ClaudeCodeEvent, PILOT_CLIENT_ID, WORKSPACE_IDS } from '@hq/core/browser';
import { describe, expect, it } from 'vitest';
import { DEMO_CLAUDE_CODE_SCRIPT } from '../lib/claude-code-demo';
import { FixtureDataSource } from './fixture-source';

const SP = WORKSPACE_IDS.salesProcess;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** «Passa a Claude Code» nei dati dimostrativi: stesse regole della RPC, conversazione di esempio. */
describe('fixture: passa a Claude Code', { timeout: 60_000 }, () => {
  async function as(email: string, stepMs = 15) {
    const ds = new FixtureDataSource();
    ds.claudeCodeStepMs = stepMs;
    await ds.signIn({ method: 'google', email });
    return ds;
  }

  it('apre, fa arrivare la conversazione, riapre la stessa sessione e chiude', async () => {
    const ds = await as('socio.demo@example.com');
    let ticks = 0;
    ds.subscribe(SP, 'claudeCode', () => ticks++);
    expect(await ds.getClaudeCode(SP)).toEqual({ mine: null, others: [] });
    const s = await ds.startClaudeCode(SP, { clientId: PILOT_CLIENT_ID });
    expect(s).toMatchObject({ phase: 'in_coda', mine: true });
    expect(s.agents).toHaveLength(19);
    let events = await ds.listClaudeCodeEvents(SP, s.id);
    for (let i = 0; i < 200 && events.length < DEMO_CLAUDE_CODE_SCRIPT.length; i++) {
      await wait(20);
      events = await ds.listClaudeCodeEvents(SP, s.id);
    }
    expect(events).toHaveLength(DEMO_CLAUDE_CODE_SCRIPT.length);
    for (const e of events) expect(ClaudeCodeEvent.safeParse(e).success).toBe(true);
    expect((await ds.listClaudeCodeEvents(SP, s.id, { afterSeq: 3 })).map((e) => e.seq)).toEqual([4, 5]);
    expect((await ds.getClaudeCode(SP)).mine).toMatchObject({ phase: 'aperta', deviceOnline: true });
    expect((await ds.startClaudeCode(SP, { clientId: null })).id).toBe(s.id);
    expect((await ds.closeClaudeCode(SP, s.id)).phase).toBe('chiusa');
    expect(ticks).toBeGreaterThan(3);
  });

  it('chiudere subito annulla; il Viewer non può', async () => {
    const ds = await as('socio.demo@example.com', 10_000);
    const s = await ds.startClaudeCode(SP, { clientId: null });
    expect((await ds.closeClaudeCode(SP, s.id)).phase).toBe('annullata');
    const v = await as('ospite.demo@example.com');
    await expect(v.startClaudeCode(SP, { clientId: null })).rejects.toMatchObject({ code: 'forbidden' });
  });
});
