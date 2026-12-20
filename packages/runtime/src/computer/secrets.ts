import { randomUUID } from 'node:crypto';

/**
 * Segreti del computer (sessione della persona, identificativo della macchina): nel portachiavi di sistema
 * (Credential Manager, Keychain, Secret Service), mai in un file (docs/PRODUZIONE.md §4.2).
 */
export interface SecretStore {
  get(account: string): Promise<string | null>;
  set(account: string, value: string): Promise<void>;
  delete(account: string): Promise<void>;
}

export const SESSION_KEYRING_SERVICE = 'hq-lab/supabase-session';
export const SESSION_ACCOUNT = 'session';
export const MACHINE_ACCOUNT = 'machine-id';

/** Interfaccia minima di `Entry` di `@napi-rs/keyring`. */
export interface KeyringEntryLike {
  getPassword(): string | null;
  setPassword(password: string): void;
  deletePassword(): boolean;
}

export class KeyringSecretStore implements SecretStore {
  private readonly makeEntry: (service: string, account: string) => KeyringEntryLike;
  private readonly service: string;
  constructor(
    makeEntry: (service: string, account: string) => KeyringEntryLike,
    service: string = SESSION_KEYRING_SERVICE,
  ) {
    this.makeEntry = makeEntry;
    this.service = service;
  }
  /** Portachiavi di sistema (`@napi-rs/keyring`, caricato solo qui). */
  static async system(service: string = SESSION_KEYRING_SERVICE): Promise<KeyringSecretStore> {
    const { Entry } = await import('@napi-rs/keyring');
    return new KeyringSecretStore((s, a) => new Entry(s, a), service);
  }
  async get(account: string) {
    return this.makeEntry(this.service, account).getPassword() ?? null;
  }
  async set(account: string, value: string) {
    this.makeEntry(this.service, account).setPassword(value);
  }
  async delete(account: string) {
    this.makeEntry(this.service, account).deletePassword();
  }
}

/** Solo per i test. */
export class MemorySecretStore implements SecretStore {
  readonly data = new Map<string, string>();
  async get(account: string) {
    return this.data.get(account) ?? null;
  }
  async set(account: string, value: string) {
    this.data.set(account, value);
  }
  async delete(account: string) {
    this.data.delete(account);
  }
}

/** Identificativo stabile di questa macchina (uguale per tutte le agenzie della persona): creato una volta. */
export async function stableMachineId(secrets: SecretStore): Promise<string> {
  const existing = await secrets.get(MACHINE_ACCOUNT);
  if (existing) return existing;
  const id = `m-${randomUUID()}`;
  await secrets.set(MACHINE_ACCOUNT, id);
  return id;
}
