/** Archivio dei token Google. Sul computer della persona, mai su Supabase. */
export interface TokenStore {
  load(account: string): Promise<StoredGoogleTokens | null>;
  save(account: string, tokens: StoredGoogleTokens): Promise<void>;
  clear(account: string): Promise<void>;
}

/** Solo ciò che serve a rinnovare l'accesso (resta sotto il limite di dimensione del portachiavi di Windows). */
export interface StoredGoogleTokens {
  refresh_token: string;
  access_token?: string | null;
  expiry_date?: number | null;
  scope?: string | null;
}

/** Interfaccia minima di `Entry` di `@napi-rs/keyring`, per poterla simulare nei test. */
export interface KeyringEntryLike {
  getPassword(): string | null;
  setPassword(password: string): void;
  deletePassword(): boolean;
}

export const KEYRING_SERVICE = 'hq-lab/google-drive';

export type KeyringEntryFactory = (service: string, account: string) => KeyringEntryLike;

/** Portachiavi di sistema (Credential Manager su Windows, Keychain su macOS, Secret Service su Linux). */
export class KeyringTokenStore implements TokenStore {
  private readonly makeEntry: KeyringEntryFactory;
  private readonly service: string;

  constructor(makeEntry: KeyringEntryFactory, service: string = KEYRING_SERVICE) {
    this.makeEntry = makeEntry;
    this.service = service;
  }

  /** Usa `@napi-rs/keyring` (caricato solo qui). */
  static async system(service: string = KEYRING_SERVICE): Promise<KeyringTokenStore> {
    const { Entry } = await import('@napi-rs/keyring');
    return new KeyringTokenStore((s, a) => new Entry(s, a), service);
  }

  async load(account: string): Promise<StoredGoogleTokens | null> {
    const raw = this.makeEntry(this.service, account).getPassword();
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as StoredGoogleTokens;
      return typeof parsed.refresh_token === 'string' ? parsed : null;
    } catch {
      return null;
    }
  }

  async save(account: string, tokens: StoredGoogleTokens): Promise<void> {
    const slim: StoredGoogleTokens = {
      refresh_token: tokens.refresh_token,
      access_token: tokens.access_token ?? null,
      expiry_date: tokens.expiry_date ?? null,
      scope: tokens.scope ?? null,
    };
    this.makeEntry(this.service, account).setPassword(JSON.stringify(slim));
  }

  async clear(account: string): Promise<void> {
    this.makeEntry(this.service, account).deletePassword();
  }
}

/** Solo per i test: nessun portachiavi, tutto in memoria. */
export class MemoryTokenStore implements TokenStore {
  private readonly data = new Map<string, StoredGoogleTokens>();
  async load(account: string) {
    return this.data.get(account) ?? null;
  }
  async save(account: string, tokens: StoredGoogleTokens) {
    this.data.set(account, tokens);
  }
  async clear(account: string) {
    this.data.delete(account);
  }
}
