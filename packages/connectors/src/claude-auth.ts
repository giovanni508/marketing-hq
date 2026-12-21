/**
 * Account Claude di un computer, da `claude auth status` (JSON). Si leggono SOLO i campi pubblici (e-mail, nome e id
 * dell'organizzazione, piano, `loggedIn`): mai token, mai file di credenziali. Quello che non è una stringa semplice
 * si scarta, il resto del testo non si conserva.
 */
export interface ClaudeAccount {
  loggedIn: boolean;
  email: string | null;
  orgName: string | null;
  /** Serve solo al computer per costruire l'indirizzo di autorizzazione dei connettori: non va mostrato né salvato. */
  orgId: string | null;
  /** `subscriptionType` (pro, max, team, enterprise…) oppure `planTier`. */
  plan: string | null;
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: tolgo i caratteri di controllo dai testi mostrati
const CONTROL = /[\u0000-\u001f\u007f]/g;

function text(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null;
  const t = v.replace(CONTROL, ' ').replace(/\s+/g, ' ').trim();
  return t && t.length <= max ? t : null;
}

const EMAIL_RE = /^[^\s@<>"'`]{1,100}@[^\s@<>"'`]{1,150}$/;
const ORG_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

/** Il primo oggetto JSON nel testo (Claude Code può stampare una riga prima), o null. */
function firstJsonObject(raw: string): Record<string, unknown> | null {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const v: unknown = JSON.parse(raw.slice(start, end + 1));
    return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * Interpreta l'output di `claude auth status`. `null` = output che non si capisce (né JSON né "non collegato"): chi
 * chiama non deve concludere che la persona è scollegata. Un output con `loggedIn: false`, o il testo "not logged in",
 * vale "non collegato".
 */
export function parseAuthStatus(stdout: string): ClaudeAccount | null {
  const obj = firstJsonObject(stdout);
  if (obj) {
    const email = text(obj.email, 254);
    const loggedIn = typeof obj.loggedIn === 'boolean' ? obj.loggedIn : email !== null;
    if (typeof obj.loggedIn !== 'boolean' && email === null) return null;
    if (!loggedIn) return { loggedIn: false, email: null, orgName: null, orgId: null, plan: null };
    const org = text(obj.orgId, 64);
    return {
      loggedIn: true,
      email: email && EMAIL_RE.test(email) ? email : null,
      orgName: text(obj.orgName, 120),
      orgId: org && ORG_ID_RE.test(org) ? org : null,
      plan: text(obj.subscriptionType, 40) ?? text(obj.planTier, 40),
    };
  }
  if (/not logged in|no account|logged out|not authenticated|non (sei )?collegat/i.test(stdout))
    return { loggedIn: false, email: null, orgName: null, orgId: null, plan: null };
  return null;
}

/** "email · piano · organizzazione", solo le parti note; null se non c'è un account. */
export function claudeAccountLabel(a: ClaudeAccount | null): string | null {
  if (!a?.loggedIn) return null;
  const plan = a.plan ? a.plan.charAt(0).toUpperCase() + a.plan.slice(1) : null;
  const parts = [a.email, plan, a.orgName].filter((p): p is string => !!p);
  return parts.length ? parts.join(' · ') : null;
}
