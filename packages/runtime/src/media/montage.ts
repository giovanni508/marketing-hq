import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { constants, setPriority, tmpdir } from 'node:os';
import { join } from 'node:path';
import { type AdaptedMedia, type MontageRequest, mediaType, SOCIAL_MEDIA_MAX_BYTES } from '@hq/core';

/**
 * Montaggio dei reel (decisione 565): unisce clip, video e foto del cliente in un solo MP4 verticale con ffmpeg, sul
 * computer di chi approva. Nessun servizio, nessuna spesa. I file arrivano da Drive: ffmpeg li apre solo come video MP4 o
 * MOV e legge solo file locali, le foto passano prima da sharp.
 */

export type FfmpegExec = (
  file: string,
  args: string[],
  options: { timeout: number; signal?: AbortSignal; maxBuffer: number },
) => Promise<{ stdout: string; stderr: string }>;

export interface MontageOptions {
  /** Programma da usare (default `HQ_FFMPEG_BIN`, poi `ffmpeg` nel PATH). */
  bin?: string;
  exec?: FfmpegExec;
  tmpDir?: string;
  /** Tempo massimo di ogni passo (default 5 minuti). */
  timeoutMs?: number;
}

const FPS = 30;
/** Sotto il limite di chi pubblica (25 MB), con margine per l'audio e l'involucro del file. */
const TARGET_BYTES = 22 * 1024 * 1024;
const MAX_BITRATE = 8_000_000;

const lowPriorityExec: FfmpegExec = (file, args, options) =>
  new Promise((resolve, reject) => {
    const child = execFile(file, args, { ...options, windowsHide: true }, (error, stdout, stderr) =>
      error ? reject(Object.assign(error, { stderr })) : resolve({ stdout, stderr }),
    );
    // il computer è quello con cui la persona sta lavorando: il montaggio cede il passo
    try {
      if (child.pid) setPriority(child.pid, constants.priority.PRIORITY_BELOW_NORMAL);
    } catch {
      // senza permesso resta la priorità normale
    }
  });

const settings = (o: MontageOptions) => ({
  bin: o.bin ?? process.env.HQ_FFMPEG_BIN ?? 'ffmpeg',
  exec: o.exec ?? lowPriorityExec,
  timeout: o.timeoutMs ?? 5 * 60_000,
});

const loadSharp = () =>
  import('sharp').then(
    (m) => m.default,
    () => null,
  );

/** Su questo computer ci sono ffmpeg con H.264 e il pezzo che prepara foto e testi. */
export async function canBuildMontage(o: MontageOptions = {}): Promise<boolean> {
  const { bin, exec } = settings(o);
  if (!(await loadSharp())) return false;
  try {
    const r = await exec(bin, ['-hide_banner', '-encoders'], { timeout: 20_000, maxBuffer: 4 * 1024 * 1024 });
    return /\blibx264\b/.test(r.stdout);
  } catch {
    return false;
  }
}

/** Durata e colori di un video, da ciò che ffmpeg racconta aprendolo. */
function probed(stderr: string): { seconds: number | null; hdr: boolean; video: boolean } {
  const d = /Duration: (\d+):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(stderr);
  const video = stderr.split('\n').find((l) => /Stream #.*Video:/.test(l)) ?? '';
  return {
    seconds: d ? Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]) : null,
    hdr: /arib-std-b67|smpte2084/.test(video),
    video: video !== '',
  };
}

/** I telefoni recenti filmano in HDR: senza conversione i colori del reel escono slavati. */
const TO_SDR =
  'zscale=t=linear:npl=150,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=mobius:desat=0,zscale=t=bt709:m=bt709:r=tv';

const markup = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/** Il testo della scena, bianco su un fondino scuro, da poggiare sul video. */
async function caption(
  sharp: NonNullable<Awaited<ReturnType<typeof loadSharp>>>,
  text: string,
  size: MontageRequest['size'],
): Promise<Buffer> {
  const unit = size.width / 1080;
  const px = Math.round((text.length > 60 ? 52 : 64) * unit);
  const words = await sharp({
    text: {
      text: `<span foreground="#ffffff">${markup(text.replace(/\s+/g, ' ').trim())}</span>`,
      font: `Segoe UI, Arial, sans-serif Bold ${px}px`,
      width: Math.round(840 * unit),
      align: 'centre',
      wrap: 'word-char',
      spacing: Math.round(12 * unit),
      rgba: true,
    },
  })
    .png()
    .toBuffer({ resolveWithObject: true });
  const [padX, padY] = [Math.round(40 * unit), Math.round(30 * unit)];
  const [w, h] = [words.info.width + padX * 2, words.info.height + padY * 2];
  const plate = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" rx="${Math.round(28 * unit)}" fill="#0a0d12" fill-opacity="0.74"/></svg>`;
  return sharp(Buffer.from(plate))
    .composite([{ input: words.data, left: padX, top: padY }])
    .png()
    .toBuffer();
}

export async function buildMontage(input: MontageRequest, o: MontageOptions = {}): Promise<AdaptedMedia> {
  const { bin, exec, timeout } = settings(o);
  const { size, scenes, signal } = input;
  const sharp = await loadSharp();
  if (!sharp) throw new Error('questo computer non sa preparare le immagini del reel');
  if (scenes.length === 0) throw new Error('il reel non ha scene');
  const total = scenes.reduce((sum, s) => sum + s.seconds, 0);
  const bitrate = Math.min(MAX_BITRATE, Math.floor((TARGET_BYTES * 8) / total));
  const [W, H] = [size.width, size.height];
  const notes = ['senza audio'];
  const dir = await mkdtemp(join(o.tmpDir ?? tmpdir(), 'hq-reel-'));
  const ffmpeg = (args: string[]) =>
    exec(bin, ['-hide_banner', '-nostdin', '-y', ...args], {
      timeout,
      maxBuffer: 16 * 1024 * 1024,
      signal,
    });
  /** Si ferma tutto: Stop, programma mancante o tempo finito. */
  const stopped = (e: unknown) => {
    const { code, killed } = e as { code?: unknown; killed?: boolean };
    return signal.aborted || code === 'ENOENT' || killed === true;
  };
  /** Un file che arriva da fuori: solo dal disco, e solo nel formato atteso. */
  const local = (format: string, path: string) => ['-protocol_whitelist', 'file', '-f', format, '-i', path];
  try {
    const parts: string[] = [];
    for (const [i, scene] of scenes.entries()) {
      signal.throwIfAborted();
      const n = i + 1;
      const frames = Math.max(1, Math.round(scene.seconds * FPS));
      const type = mediaType(scene.media.bytes);
      if (type === null) throw new Error(`"${scene.media.name}" non è una foto né un video MP4 o MOV`);
      const source = join(dir, `scena-${n}.${type}`);
      const inputs: string[] = [];
      let picture: string;
      let hdr = false;
      if (type === 'mp4') {
        await writeFile(source, scene.media.bytes);
        // senza un'uscita ffmpeg descrive il file e chiude con un errore: qui serve solo la descrizione
        const about = probed(
          await ffmpeg(local('mov', source)).then(
            (r) => r.stderr,
            (e: Error & { stderr?: string }) => {
              if (stopped(e)) throw e;
              return e.stderr ?? '';
            },
          ),
        );
        if (!about.video) throw new Error(`"${scene.media.name}" non è un video leggibile`);
        if (about.seconds !== null && scene.seconds - about.seconds > 0.3)
          notes.push(`scena ${n}: il video finisce prima, l’ultima immagine resta ferma`);
        hdr = about.hdr;
        inputs.push(...local('mov', source));
        picture = [
          'setpts=PTS-STARTPTS',
          `fps=${FPS}`,
          `scale=${W}:${H}:force_original_aspect_ratio=increase:flags=lanczos`,
          `crop=${W}:${H}`,
          ...(hdr ? [TO_SDR] : []),
          `tpad=stop_mode=clone:stop_duration=${scene.seconds}`,
        ].join(',');
      } else {
        const photo = join(dir, `scena-${n}-foto.png`);
        // il doppio della misura: lo zoom lento si muove di mezzo pixel alla volta e non trema
        await sharp(scene.media.bytes, { limitInputPixels: 64_000_000 })
          .autoOrient()
          .resize(W * 2, H * 2, { fit: 'cover', position: sharp.strategy.attention })
          .flatten({ background: '#ffffff' })
          .png({ compressionLevel: 1 })
          .toFile(photo);
        inputs.push(...local('png_pipe', photo));
        // una foto si avvicina, la successiva si allontana
        const zoom = i % 2 === 0 ? `1+0.08*on/${frames}` : `1.08-0.08*on/${frames}`;
        picture = `zoompan=z='${zoom}':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=${frames}:s=${W}x${H}:fps=${FPS}`;
      }
      let graph = `[0:v:0]${picture},setsar=1,format=yuv420p[scena]`;
      if (scene.text?.trim()) {
        const path = join(dir, `scena-${n}-testo.png`);
        await writeFile(path, await caption(sharp, scene.text, size));
        inputs.push(...local('png_pipe', path));
        // sopra i comandi e la descrizione che l'app mette in basso, sotto i volti che di solito stanno in alto
        graph += `;[scena][1:v]overlay=x=(W-w)/2:y=H*0.62-h:eof_action=repeat,format=yuv420p[fine]`;
      } else graph = graph.replace('[scena]', '[fine]');
      const part = `parte-${n}.mp4`;
      const encode = (filter: string) =>
        ffmpeg([
          ...['-loglevel', 'error', ...inputs, '-filter_complex', filter],
          ...['-map', '[fine]', '-frames:v', String(frames), '-an'],
          ...['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-profile:v', 'high'],
          ...['-maxrate', String(bitrate), '-bufsize', String(bitrate * 2), '-g', String(FPS * 2)],
          ...['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709'],
          ...['-video_track_timescale', '15360', join(dir, part)],
        ]);
      try {
        await encode(graph).catch((e) => {
          // non tutti gli ffmpeg convertono i colori HDR: meglio un reel un po' slavato che nessun reel
          if (!hdr || stopped(e)) throw e;
          return encode(graph.replace(`,${TO_SDR}`, ''));
        });
      } catch (e) {
        if (stopped(e)) throw e;
        throw new Error(`scena ${n} non montata: "${scene.media.name}" non si lascia leggere`);
      }
      parts.push(part);
    }
    const list = join(dir, 'parti.txt');
    await writeFile(list, parts.map((p) => `file '${p}'\n`).join(''));
    const reel = join(dir, 'reel.mp4');
    await ffmpeg([
      '-loglevel',
      'error',
      ...local('concat', list),
      // una traccia muta: alcuni canali rifiutano i video che non ne hanno nessuna
      ...['-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo'],
      ...['-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '96k'],
      ...['-shortest', '-movflags', '+faststart', reel],
    ]);
    const content = new Uint8Array(await readFile(reel));
    if (content.byteLength > SOCIAL_MEDIA_MAX_BYTES)
      throw new Error('il reel supera i 25 MB che si possono pubblicare: accorcia le scene');
    const note = notes.join('; ');
    return { content, extension: 'mp4', note: `${note[0]?.toUpperCase()}${note.slice(1)}.` };
  } catch (e) {
    const err = e as Error & { code?: unknown; stderr?: string };
    if (signal.aborted) throw new Error('fermato con Stop');
    if (err.code === 'ENOENT') throw new Error('ffmpeg non trovato su questo computer');
    if (stopped(e)) throw new Error('montaggio troppo lento: interrotto');
    // niente percorsi del computer né output del programma: gli errori di ffmpeg hanno `stderr`, i nostri no
    if (err.stderr !== undefined) throw new Error('montaggio non riuscito');
    throw err;
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}
