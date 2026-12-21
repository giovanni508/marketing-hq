import { describe, expect, it } from 'vitest';
import { claudeAccountLabel, type ExecFn, parseAuthStatus, readClaudeAccount } from '../src/node.ts';

const FULL = JSON.stringify({
  loggedIn: true,
  authMethod: 'claude.ai',
  email: 'ada@studio-ada.example',
  orgId: '11111111-2222-4333-8444-555555555555',
  orgName: 'Studio Ada',
  subscriptionType: 'team',
  planTier: 'team_standard',
  // campi che non si devono mai leggere
  accessToken: 'segreto-da-non-leggere',
  refreshToken: 'altro-segreto',
});

describe('parseAuthStatus', () => {
  it('legge solo i campi pubblici e mai altro', () => {
    const a = parseAuthStatus(FULL);
    expect(a).toEqual({
      loggedIn: true,
      email: 'ada@studio-ada.example',
      orgName: 'Studio Ada',
      orgId: '11111111-2222-4333-8444-555555555555',
      plan: 'team',
    });
    expect(JSON.stringify(a)).not.toMatch(/segreto|token/i);
  });

  it('usa planTier se manca subscriptionType, e accetta una riga prima del JSON', () => {
    const a = parseAuthStatus(
      `Checking...\n${JSON.stringify({ loggedIn: true, email: 'b@x.example', planTier: 'pro' })}\n`,
    );
    expect(a).toMatchObject({
      loggedIn: true,
      email: 'b@x.example',
      plan: 'pro',
      orgName: null,
      orgId: null,
    });
  });

  it('non collegato: JSON con loggedIn false oppure testo', () => {
    expect(parseAuthStatus('{"loggedIn": false}')).toMatchObject({ loggedIn: false, email: null });
    expect(parseAuthStatus('Not logged in. Run `claude auth login`.')).toMatchObject({ loggedIn: false });
  });

  it('output strano: null (non si conclude che è scollegato)', () => {
    expect(parseAuthStatus('')).toBeNull();
    expect(parseAuthStatus('qualcosa di inatteso')).toBeNull();
    expect(parseAuthStatus('{ rotto')).toBeNull();
    expect(parseAuthStatus('{"foo": 1}')).toBeNull();
    expect(parseAuthStatus('[1,2]')).toBeNull();
  });

  it('scarta valori non validi: e-mail strana, campi non stringa, testi enormi, controlli', () => {
    const a = parseAuthStatus(
      JSON.stringify({
        loggedIn: true,
        email: 'non-una-email',
        orgName: 'A'.repeat(500),
        orgId: 5,
        subscriptionType: { x: 1 },
        planTier: 'pro\nmax',
      }),
    );
    expect(a).toEqual({ loggedIn: true, email: null, orgName: null, orgId: null, plan: 'pro max' });
  });

  it('senza loggedIn ma con e-mail vale collegato', () => {
    expect(parseAuthStatus('{"email":"c@x.example"}')).toMatchObject({ loggedIn: true });
  });
});

describe('claudeAccountLabel', () => {
  it('email · piano · organizzazione, saltando le parti mancanti', () => {
    expect(claudeAccountLabel(parseAuthStatus(FULL))).toBe('ada@studio-ada.example · Team · Studio Ada');
    expect(
      claudeAccountLabel({ loggedIn: true, email: 'a@x.example', orgName: null, orgId: null, plan: 'pro' }),
    ).toBe('a@x.example · Pro');
    expect(
      claudeAccountLabel({ loggedIn: false, email: null, orgName: null, orgId: null, plan: null }),
    ).toBeNull();
    expect(claudeAccountLabel(null)).toBeNull();
  });
});

describe('readClaudeAccount', () => {
  const ok =
    (stdout: string): ExecFn =>
    async () => ({ stdout, stderr: '' });
  it('legge lo stato', async () => {
    const calls: string[][] = [];
    const exec: ExecFn = async (_f, args) => {
      calls.push(args);
      return { stdout: FULL, stderr: '' };
    };
    const r = await readClaudeAccount(exec);
    expect(r.installed).toBe(true);
    expect(r.account?.email).toBe('ada@studio-ada.example');
    expect(calls).toEqual([['auth', 'status']]);
  });
  it('Claude Code assente', async () => {
    const r = await readClaudeAccount(async () => {
      throw Object.assign(new Error('spawn'), { code: 'ENOENT' });
    });
    expect(r).toEqual({ installed: false, account: null });
  });
  it('scollegato con codice di uscita 1 ma stato stampato', async () => {
    const r = await readClaudeAccount(async () => {
      throw Object.assign(new Error('exit 1'), { stdout: '{"loggedIn": false}' });
    });
    expect(r).toMatchObject({ installed: true, account: { loggedIn: false } });
  });
  it('errore senza output o output strano: account null', async () => {
    expect(
      (
        await readClaudeAccount(async () => {
          throw new Error('timeout');
        })
      ).account,
    ).toBeNull();
    expect((await readClaudeAccount(ok('boh'))).account).toBeNull();
  });
});
