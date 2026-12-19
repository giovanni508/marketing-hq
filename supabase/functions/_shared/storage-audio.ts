import { type Id, voicePath, type VoiceAudioStore } from '@hq/core';

/** Il pezzo di supabase-js che serve (permette di provarlo senza rete). */
interface StorageLike {
  from(bucket: string): {
    upload(
      path: string,
      body: Uint8Array,
      options: { contentType: string; upsert: boolean },
    ): Promise<{ error: { message: string } | null }>;
    download(path: string): Promise<{ data: Blob | null; error: { message: string } | null }>;
    remove(paths: string[]): Promise<{ error: { message: string } | null }>;
  };
}

/**
 * Audio dei vocali nello Storage privato `telegram-voice` (docs/TELEGRAM.md §4). Scrive e cancella con il ruolo di
 * servizio; la lettura da parte del computer che trascrive passa dalla sua sessione (policy
 * `private.telegram_voice_readable`), non da qui.
 */
export class SupabaseVoiceAudioStore implements VoiceAudioStore {
  constructor(
    private readonly storage: StorageLike,
    private readonly bucket = 'telegram-voice',
  ) {}

  async put(input: { workspaceId: Id; proposalId: Id; audio: Uint8Array; mimeType: string }): Promise<{ path: string }> {
    const path = voicePath(input.workspaceId, input.proposalId, input.mimeType);
    const { error } = await this.storage
      .from(this.bucket)
      .upload(path, input.audio, { contentType: input.mimeType.split(';')[0] ?? 'audio/ogg', upsert: true });
    if (error) throw new Error(`audio non salvato: ${error.message}`);
    return { path };
  }

  async get(path: string): Promise<Uint8Array> {
    const { data, error } = await this.storage.from(this.bucket).download(path);
    if (error || !data) throw new Error('audio non trovato (già cancellato?)');
    return new Uint8Array(await data.arrayBuffer());
  }

  async remove(path: string): Promise<void> {
    const { error } = await this.storage.from(this.bucket).remove([path]);
    if (error) throw new Error(`audio non cancellato: ${error.message}`);
  }
}
