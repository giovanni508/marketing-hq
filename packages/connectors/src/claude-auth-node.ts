import { type ClaudeAccount, parseAuthStatus } from './claude-auth.ts';
import { claudeBin, defaultExec, type ExecFn } from './claude-cli.ts';

export interface ClaudeAuthRead {
  installed: boolean;
  /** `null` = non si è riusciti a leggere (output strano, timeout). */
  account: ClaudeAccount | null;
}

/** `claude auth status`. Non lancia mai: Claude Code assente → `installed: false`; output non capito → `account: null`. */
export async function readClaudeAccount(
  exec: ExecFn = defaultExec,
  timeoutMs = 20_000,
): Promise<ClaudeAuthRead> {
  try {
    const { stdout } = await exec(claudeBin(), ['auth', 'status'], { timeoutMs });
    return { installed: true, account: parseAuthStatus(stdout) };
  } catch (e) {
    const err = e as NodeJS.ErrnoException & { stdout?: string };
    if (err.code === 'ENOENT') return { installed: false, account: null };
    // da scollegato Claude Code può uscire con codice 1 ma stampare comunque lo stato
    if (err.stdout) return { installed: true, account: parseAuthStatus(err.stdout) };
    return { installed: true, account: null };
  }
}
