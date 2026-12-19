import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';
import { FakeVoiceTranscriber, type VoiceTranscriber } from '@hq/core';

/**
 * Trascrittore locale dei vocali di Telegram (decisione 150): whisper.cpp sul computer della squadra. Gratis e senza
 * rete: nessun servizio a pagamento, nessun audio fuori dal computer. Si configura con variabili d'ambiente:
 *
 * - `HQ_TRANSCRIBER`: `whisper` (o `whisper-cpp`) | `fake` (prove e simulazione) | assente o `off` (il computer NON dichiara `transcriber`)
 * - `HQ_WHISPER_BIN`: eseguibile (`whisper-cli`, o `main` nelle versioni vecchie)
 * - `HQ_WHISPER_MODEL`: file del modello, es. `ggml-small.bin`
 * - `HQ_FFMPEG_BIN`: ffmpeg per convertire OGG/Opus in WAV 16 kHz mono (default `ffmpeg` nel PATH)
 */

export type ExecFileFn = (
  file: string,
  args: string[],
  options: { timeout: number; signal?: AbortSignal; maxBuffer: number },
) => Promise<{ stdout: string; stderr: string }>;

const defaultExec: ExecFileFn = (file, args, options) =>
  promisify(execFile)(file, args, { ...options, windowsHide: true }) as Promise<{
    stdout: string;
    stderr: string;
  }>;

export interface WhisperCppOptions {
  bin: string;
  model: string;
  ffmpegBin?: string;
  /** Tempo massimo per conversione e trascrizione (default 3 minuti). */
  timeoutMs?: number;
  exec?: ExecFileFn;
  /** Per i test: esistenza dei file (default `fs.existsSync`). */
  fileExists?: (path: string) => boolean;
  /** Cartella dei file temporanei (default quella di sistema). */
  tmpDir?: string;
}

/** Formato d'ingresso esplicito per ffmpeg: non si lascia che lo indovini dal contenuto (file che arrivano da fuori). */
const FFMPEG_FORMAT: Record<string, string> = {
  'audio/ogg': 'ogg',
  // MediaRecorder: Chrome/Android registrano webm/opus, Safari mp4/aac (dettatura dall'app, decisione 177)
  'audio/webm': 'webm',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'mov',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
};
/** Durata massima convertita (un vocale che diventa ordine dura al massimo 120 s). */
const MAX_SECONDS = '120';
const EXT: Record<string, string> = {
  'audio/ogg': 'oga',
  'audio/webm': 'webm',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/wav': 'wav',
};

export class WhisperCppTranscriber implements VoiceTranscriber {
  readonly kind = 'whisper-cpp';
  private readonly o: Required<Pick<WhisperCppOptions, 'bin' | 'model' | 'ffmpegBin' | 'timeoutMs'>> &
    WhisperCppOptions;

  constructor(options: WhisperCppOptions) {
    this.o = { ffmpegBin: 'ffmpeg', timeoutMs: 180_000, ...options };
  }

  /** Pronto solo se eseguibile e modello ci sono (un percorso nel PATH, come `ffmpeg`, si lascia al momento dell'uso). */
  async available(): Promise<boolean> {
    const exists = this.o.fileExists ?? existsSync;
    return (
      exists(this.o.bin) &&
      exists(this.o.model) &&
      (!isAbsolute(this.o.ffmpegBin) || exists(this.o.ffmpegBin))
    );
  }

  async transcribe(
    input: { audio: Uint8Array; mimeType: string; durationSeconds: number; language: 'it' },
    signal?: AbortSignal,
  ): Promise<{ text: string; language: string | null; durationMs: number }> {
    const exec = this.o.exec ?? defaultExec;
    const started = Date.now();
    const format = FFMPEG_FORMAT[input.mimeType.split(';')[0]?.trim().toLowerCase() ?? ''];
    if (!format) throw new Error('formato audio non supportato');
    const dir = await mkdtemp(join(this.o.tmpDir ?? tmpdir(), 'hq-whisper-'));
    const limits = { timeout: this.o.timeoutMs, maxBuffer: 16 * 1024 * 1024, ...(signal ? { signal } : {}) };
    try {
      const source = join(dir, `audio.${EXT[input.mimeType.split(';')[0]?.trim() ?? ''] ?? 'bin'}`);
      const wav = join(dir, 'audio.wav');
      const base = join(dir, 'testo');
      await writeFile(source, input.audio);
      // argomenti passati come elenco (mai una shell): il percorso del file non è una stringa di comando
      await exec(
        this.o.ffmpegBin,
        [
          '-nostdin',
          '-y',
          // solo file locali, formato d'ingresso esplicito, al massimo 120 s: l'audio viene da Telegram
          '-protocol_whitelist',
          'file',
          '-f',
          format,
          '-i',
          source,
          '-t',
          MAX_SECONDS,
          '-ar',
          '16000',
          '-ac',
          '1',
          '-c:a',
          'pcm_s16le',
          wav,
        ],
        limits,
      );
      await exec(
        this.o.bin,
        ['-m', this.o.model, '-f', wav, '-l', input.language, '-nt', '-np', '-otxt', '-of', base],
        limits,
      );
      const text = (await readFile(`${base}.txt`, 'utf8')).replace(/\s+/g, ' ').trim();
      return { text, language: input.language, durationMs: Date.now() - started };
    } catch (e) {
      // niente percorsi del computer né output del processo nel messaggio: serve solo a dire "non è riuscito"
      const err = e as Error & { code?: string; killed?: boolean };
      if (signal?.aborted) throw new Error('trascrizione interrotta');
      if (err.code === 'ENOENT')
        throw new Error('programma di trascrizione non trovato (controlla HQ_WHISPER_BIN e HQ_FFMPEG_BIN)');
      if (err.killed) throw new Error('trascrizione troppo lenta: interrotta');
      throw new Error('trascrizione non riuscita');
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}

/**
 * Trascrittore scelto dalle variabili d'ambiente, o null: senza, il computer non dichiara la capacità `transcriber`
 * (e i vocali del bot ricevono "scrivilo con /ordine"). Mai un servizio a pagamento.
 */
export function transcriberFromEnv(
  env: Record<string, string | undefined> = process.env,
  overrides: Partial<WhisperCppOptions> = {},
): VoiceTranscriber | null {
  const mode = (env.HQ_TRANSCRIBER ?? '').trim().toLowerCase();
  if (mode === 'fake') return new FakeVoiceTranscriber();
  if (mode !== 'whisper-cpp' && mode !== 'whisper') return null;
  const bin = env.HQ_WHISPER_BIN?.trim();
  const model = env.HQ_WHISPER_MODEL?.trim();
  if (!bin || !model) return null;
  return new WhisperCppTranscriber({
    bin,
    model,
    ...(env.HQ_FFMPEG_BIN?.trim() ? { ffmpegBin: env.HQ_FFMPEG_BIN.trim() } : {}),
    ...overrides,
  });
}
