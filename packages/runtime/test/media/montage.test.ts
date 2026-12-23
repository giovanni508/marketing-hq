import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fitPhoto } from '../../src/media/fit.ts';
import { buildMontage, canBuildMontage, type FfmpegExec, inkOn } from '../../src/media/montage.ts';
import { MuapiGenerator } from '../../src/media/muapi.ts';

const size = { width: 1080, height: 1920 };
const signal = () => new AbortController().signal;
const FTYP = new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);
const solid = (width: number, height: number, background: string) =>
  sharp({ create: { width, height, channels: 3, background } });

let tmp: string;
beforeAll(() => {
  tmp = mkdtempSync(join(tmpdir(), 'hq-prova-reel-'));
});
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const dies =
  (error: object): FfmpegExec =>
  () =>
    Promise.reject(Object.assign(new Error('C:\\Users\\qualcuno\\segreto: rotto'), error));

describe('montaggio dei reel (565)', () => {
  it('gli errori si leggono e non dicono percorsi; la cartella temporanea sparisce', async () => {
    const scenes = [{ seconds: 3, text: null, media: { name: 'sala.mp4', bytes: FTYP } }];
    const run = (exec: FfmpegExec, s = signal()) =>
      buildMontage({ size, scenes, signal: s }, { exec, tmpDir: tmp });
    await expect(run(dies({ code: 'ENOENT' }))).rejects.toThrow('ffmpeg non trovato su questo computer');
    await expect(run(dies({ killed: true, stderr: '' }))).rejects.toThrow(
      'montaggio troppo lento: interrotto',
    );
    await expect(run(dies({ code: 1, stderr: 'Invalid data' }))).rejects.toThrow(
      '"sala.mp4" non è un video leggibile',
    );
    const stop = new AbortController();
    stop.abort();
    await expect(run(dies({ code: 'ABORT_ERR' }), stop.signal)).rejects.toThrow('fermato con Stop');
    expect(readdirSync(tmp)).toEqual([]);
  });

  it('un documento non passa per una scena', async () => {
    const pdf = new TextEncoder().encode('%PDF-1.7 listino');
    const calls: string[][] = [];
    await expect(
      buildMontage(
        {
          size,
          signal: signal(),
          scenes: [{ seconds: 3, text: null, media: { name: 'x.pdf', bytes: pdf } }],
        },
        {
          tmpDir: tmp,
          exec: async (_f, args) => {
            calls.push(args);
            return { stdout: '', stderr: '' };
          },
        },
      ),
    ).rejects.toThrow('"x.pdf" non è una foto né un video MP4 o MOV');
    expect(calls).toEqual([]);
  });

  it('ffmpeg apre i file di altri solo dal disco e solo come MP4 o MOV; il testo non finisce nei comandi', async () => {
    const calls: string[][] = [];
    const video = 'Duration: 00:00:05.00\n  Stream #0:0: Video: h264, yuv420p(tv, bt709)';
    const text = "Prova'; [0:v]movie=http://esempio.it";
    await buildMontage(
      { size, signal: signal(), scenes: [{ seconds: 3, text, media: { name: 'a.mp4', bytes: FTYP } }] },
      {
        tmpDir: tmp,
        exec: async (_f, args) => {
          calls.push(args);
          return { stdout: '', stderr: video };
        },
      },
      // il finto non scrive il file finale: qui contano i comandi
    ).catch(() => {});
    expect(calls).toHaveLength(3);
    for (const args of calls) {
      const at = args.indexOf('-i');
      expect(args.slice(at - 4, at - 1)).toEqual(['-protocol_whitelist', 'file', '-f']);
      expect(args.join(' ')).not.toContain('esempio.it');
    }
    expect(calls[0]?.slice(-3)).toEqual(['mov', '-i', expect.stringContaining('scena-1.mp4')]);
  });

  it('una scena di solo testo vuole il testo e un colore vero, che finisce nei comandi (573)', async () => {
    const calls: string[][] = [];
    const run = (text: string | null, background: string) =>
      buildMontage(
        { size, signal: signal(), scenes: [{ seconds: 3, text, media: { background } }] },
        {
          tmpDir: tmp,
          exec: async (_f, args) => {
            calls.push(args);
            return { stdout: '', stderr: '' };
          },
        },
      );
    for (const [text, colour] of [
      [null, '#112233'],
      ['  ', '#112233'],
      ['Ciao', 'red'],
      ['Ciao', '#112233,movie=x'],
    ] as const)
      await expect(run(text, colour)).rejects.toThrow(
        'la scena 1 è di solo testo: servono il testo e un colore',
      );
    expect(calls).toEqual([]);
    await run('Ciao', '#1F3A5F').catch(() => {});
    expect(calls[0]?.join(' ')).toContain('fade=t=in:st=0:d=0.35:color=0x1F3A5F');
  });

  it('la scritta si legge su ogni colore del cliente', () => {
    expect(['#000000', '#1F3A5F', '#B00020', '#0a7d4f'].map(inkOn)).toEqual(Array(4).fill('#ffffff'));
    expect(['#FFFFFF', '#F2C14E', '#7FD1AE', '#ff8a5c'].map(inkOn)).toEqual(Array(4).fill('#0a0d12'));
  });

  it('dice se questo computer sa montare, e non lo richiede a ogni giro', async () => {
    let asked = 0;
    let now = 0;
    const exec: FfmpegExec = async () => {
      asked++;
      return { stdout: ' V....D libx264 H.264', stderr: '' };
    };
    const g = new MuapiGenerator({ dataDir: tmp, montage: { exec }, now: () => now });
    expect(await g.canMontage()).toBe(true);
    expect(await g.canMontage()).toBe(true);
    expect(asked).toBe(1);
    now = 11 * 60_000;
    await g.canMontage();
    expect(asked).toBe(2);
    expect(await canBuildMontage({ exec: dies({ code: 'ENOENT' }) })).toBe(false);
    expect(await canBuildMontage({ exec: async () => ({ stdout: 'h264_mf', stderr: '' }) })).toBe(false);
  });
});

const real = await canBuildMontage();
describe.skipIf(!real)('montaggio con ffmpeg vero', () => {
  it('video corto, foto e testo diventano un MP4 verticale con traccia muta', {
    timeout: 120_000,
  }, async () => {
    const clip = join(tmp, 'clip.mp4');
    const make = ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=640x360:r=25:d=1'];
    execFileSync('ffmpeg', [...make, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', clip]);
    const photo = await solid(1600, 900, '#0000ff').jpeg().toBuffer();
    const out = await buildMontage({
      size: { width: 270, height: 480 },
      signal: signal(),
      scenes: [
        { seconds: 1.5, text: null, media: { name: 'clip.mp4', bytes: new Uint8Array(readFileSync(clip)) } },
        {
          seconds: 1,
          text: 'Prova <gratis> & subito',
          media: { name: 'f.jpg', bytes: new Uint8Array(photo) },
        },
        { seconds: 1, text: 'Ti aspettiamo', media: { background: '#00aa44' } },
      ],
    });
    expect(out.extension).toBe('mp4');
    expect(out.note).toBe('Senza audio; scena 1: il video finisce prima, l’ultima immagine resta ferma.');
    const reel = join(tmp, 'reel.mp4');
    writeFileSync(reel, out.content);
    const frame = (at: string) =>
      execFileSync('ffmpeg', [
        ...['-loglevel', 'error', '-ss', at, '-i', reel, '-frames:v', '1'],
        ...['-f', 'image2pipe', '-c:v', 'png', '-'],
      ]);
    const colour = async (at: string, x: number, y: number) => {
      const { data, info } = await sharp(frame(at)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      expect([info.width, info.height]).toEqual([270, 480]);
      return [...data.subarray((y * info.width + x) * 3, (y * info.width + x) * 3 + 3)];
    };
    const [r, , b] = await colour('1.3', 135, 240);
    expect(r).toBeGreaterThan(200);
    expect(b).toBeLessThan(60);
    const [r2, , b2] = await colour('2.2', 135, 40);
    expect(b2).toBeGreaterThan(200);
    expect(r2).toBeLessThan(60);
    const [r3 = 0, g3 = 0] = await colour('3.2', 20, 40);
    expect(g3 - r3).toBeGreaterThan(120);
  });
});

describe('foto del cliente al formato del post', () => {
  it('raddrizza, ritaglia e toglie i dati del telefono', async () => {
    const bytes = await solid(2000, 1500, '#336699')
      .jpeg()
      .withMetadata({ orientation: 6 })
      .withExifMerge({ IFD0: { Make: 'Telefono' }, IFD3: { GPSLatitude: '45/1 27/1 0/1' } })
      .toBuffer();
    expect((await sharp(bytes).metadata()).orientation).toBe(6);
    const out = await fitPhoto(
      { name: 'sala.jpg', bytes: new Uint8Array(bytes) },
      { width: 1080, height: 1350 },
    );
    const m = await sharp(out.content).metadata();
    expect([m.width, m.height, m.orientation, m.exif]).toEqual([1080, 1350, undefined, undefined]);
    expect(out).toMatchObject({ extension: 'jpg' });
    expect(out.note).toBeUndefined();
  });

  it('dice quando la foto è piccola e rifiuta ciò che non è una foto', async () => {
    const small = await solid(500, 500, '#fff').png().toBuffer();
    const out = await fitPhoto(
      { name: 'x.png', bytes: new Uint8Array(small) },
      { width: 1080, height: 1080 },
    );
    expect(out).toMatchObject({ extension: 'png', note: 'ingrandita: la foto è 500×500' });
    await expect(fitPhoto({ name: 'x.mp4', bytes: FTYP }, size)).rejects.toThrow(
      '"x.mp4" non è un\'immagine PNG, JPG o WebP',
    );
  });
});
