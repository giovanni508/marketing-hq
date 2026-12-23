import type {
  AdaptedMedia,
  MediaGenerator,
  MediaItem,
  MediaOutcome,
  MediaRequest,
  MontageRequest,
} from '@hq/core';

/**
 * Generatore finto della demo e dello scenario (decisione 554): al posto di MuAPI disegna un'immagine con variante,
 * formato e prompt, così in Drive si vede cosa sarebbe arrivato. Nessuna rete, nessuna spesa.
 */
export class FakeMediaGenerator implements MediaGenerator {
  readonly requests: Array<Pick<MediaRequest, 'draftId' | 'requestId' | 'resend'> & { itemId: string }> = [];
  private readonly o: { delayMs?: number; outcome?: (r: MediaRequest) => MediaOutcome | null };

  constructor(o: { delayMs?: number; outcome?: (r: MediaRequest) => MediaOutcome | null } = {}) {
    this.o = o;
  }

  /** Nel computer simulato la capacità c'è sempre. */
  async available(): Promise<boolean> {
    return true;
  }

  async generate(r: MediaRequest): Promise<MediaOutcome> {
    this.requests.push({ draftId: r.draftId, itemId: r.item.id, requestId: r.requestId, resend: r.resend });
    const requestId = r.requestId ?? `finta_${this.requests.length}`;
    await r.sending();
    const forced = this.o.outcome?.(r);
    if (forced) return forced;
    await r.accepted(requestId);
    if (this.o.delayMs) await new Promise((done) => setTimeout(done, this.o.delayMs));
    return r.item.kind === 'video'
      ? { state: 'ready', requestId, content: SAMPLE_CLIP, extension: 'mp4', note: 'Video di esempio.' }
      : { state: 'ready', requestId, content: await drawing(r.item), extension: 'png' };
  }

  /** Una foto vera si ritaglia, un segnaposto della demo diventa un disegno con il suo nome. */
  async adapt(photo: { name: string; bytes: Uint8Array }, item: MediaItem): Promise<AdaptedMedia> {
    const { default: sharp } = await import('sharp');
    const content = await sharp(photo.bytes)
      .autoOrient()
      .resize(item.size.width, item.size.height, { fit: 'cover' })
      .png()
      .toBuffer()
      .catch(() => drawing({ ...item, prompt: `Foto del cliente: ${photo.name}` }));
    return { content: new Uint8Array(content), extension: 'png' };
  }

  async canMontage(): Promise<boolean> {
    return true;
  }

  async montage(input: MontageRequest): Promise<AdaptedMedia> {
    const n = input.scenes.length;
    return {
      content: SAMPLE_CLIP,
      extension: 'mp4',
      note: `Video di esempio al posto di ${n} ${n === 1 ? 'scena' : 'scene'}. Senza audio.`,
    };
  }
}

const xml = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/** Il prompt a righe, al massimo sette: un'immagine di prova si guarda, non si legge tutta. */
function wrapped(text: string, width: number): string[] {
  const rows: string[] = [''];
  for (const word of text.split(/\s+/)) {
    const last = rows.at(-1) as string;
    if (last !== '' && last.length + word.length + 1 > width) rows.push(word);
    else rows[rows.length - 1] = last === '' ? word : `${last} ${word}`;
  }
  return rows.length > 7 ? [...rows.slice(0, 6), `${rows[6]}…`] : rows;
}

/** Un colore per variante, sempre lo stesso nei suoi formati. */
const GROUNDS = ['#12463f', '#5b2a1e', '#23385e', '#4a4a1c', '#4b2348', '#1f4a59'];

async function drawing(item: MediaItem): Promise<Uint8Array> {
  const { default: sharp } = await import('sharp');
  const { width: w, height: h } = item.size;
  const variant = item.id.split('_')[0] ?? item.id;
  const ground = GROUNDS[(Number(/\d+/.exec(variant)?.[0] ?? 1) - 1) % GROUNDS.length];
  const rows = wrapped(item.prompt, 44)
    .map(
      (row, i) => `<text x="80" y="${h - 480 + i * 56}" font-size="40" fill="#ffffffcc">${xml(row)}</text>`,
    )
    .join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" font-family="Segoe UI, Arial, sans-serif"><rect width="${w}" height="${h}" fill="${ground}"/><circle cx="${w * 0.72}" cy="${h * 0.3}" r="${w * 0.3}" fill="#ffffff1f"/><text x="80" y="240" font-size="180" font-weight="700" fill="#fff">${xml(variant.toUpperCase())}</text><text x="80" y="320" font-size="48" fill="#ffffffcc">Immagine di esempio, ${w}×${h}</text>${rows}</svg>`;
  return new Uint8Array(await sharp(Buffer.from(svg)).png({ compressionLevel: 9, palette: true }).toBuffer());
}

/** Un secondo di video vero (H.264, tinta unita), così il file si apre. */
const SAMPLE_CLIP = new Uint8Array(
  Buffer.from(
    [
      'AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAANVbW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAA+gAAQAAAQAA',
      'AAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAA',
      'AqR0cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAAA+gAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAA',
      'AAAAAAAAAAAAAABAAAAAALQAAAFAAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAAPoAAAQAAABAAAAAAIcbWRpYQAAACBtZGhk',
      'AAAAAAAAAAAAAAAAAAAoAAAAKABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAABx21p',
      'bmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAAYdzdGJsAAAAw3N0c2QA',
      'AAAAAAAAAQAAALNhdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAALQBQABIAAAASAAAAAAAAAABDExhdmMgbGlieDI2NAAAAAAA',
      'AAAAAAAAAAAAAAAAAAAAGP//AAAAOWF2Y0MBZAAV/+EAG2dkABWscgRDAp5/ARAAAAMAEAAAAwCg8WLYRgEAB2joQ4GUsiz9+PgA',
      'AAAAEHBhc3AAAAABAAAAAQAAABRidHJ0AAAAAAAAGPAAAAAAAAAAGHN0dHMAAAAAAAAAAQAAAAUAAAgAAAAAFHN0c3MAAAAAAAAA',
      'AQAAAAEAAAA4Y3R0cwAAAAAAAAAFAAAAAQAAEAAAAAABAAAoAAAAAAEAABAAAAAAAQAAAAAAAAABAAAIAAAAABxzdHNjAAAAAAAA',
      'AAEAAAABAAAABQAAAAEAAAAoc3RzegAAAAAAAAAAAAAABQAAAuYAAAAOAAAADgAAAA4AAAAOAAAAFHN0Y28AAAAAAAAAAQAAA4UA',
      'AAA9dWR0YQAAADVtZXRhAAAAAAAAACFoZGxyAAAAAAAAAABtZGlyYXBwbAAAAAAAAAAAAAAAAAhpbHN0AAAACGZyZWUAAAMmbWRh',
      'dAAAArAGBf//rNxF6b3m2Ui3lizYINkj7u94MjY0IC0gY29yZSAxNjUgcjMyMjMgMDQ4MGNiMCAtIEguMjY0L01QRUctNCBBVkMg',
      'Y29kZWMgLSBDb3B5bGVmdCAyMDAzLTIwMjUgLSBodHRwOi8vd3d3LnZpZGVvbGFuLm9yZy94MjY0Lmh0bWwgLSBvcHRpb25zOiBj',
      'YWJhYz0xIHJlZj0xNiBkZWJsb2NrPTE6MDowIGFuYWx5c2U9MHgzOjB4MTMzIG1lPXVtaCBzdWJtZT0xMCBwc3k9MSBwc3lfcmQ9',
      'MS4wMDowLjAwIG1peGVkX3JlZj0xIG1lX3JhbmdlPTI0IGNocm9tYV9tZT0xIHRyZWxsaXM9MiA4eDhkY3Q9MSBjcW09MCBkZWFk',
      'em9uZT0yMSwxMSBmYXN0X3Bza2lwPTEgY2hyb21hX3FwX29mZnNldD0tMiB0aHJlYWRzPTEwIGxvb2thaGVhZF90aHJlYWRzPTEg',
      'c2xpY2VkX3RocmVhZHM9MCBucj0wIGRlY2ltYXRlPTEgaW50ZXJsYWNlZD0wIGJsdXJheV9jb21wYXQ9MCBjb25zdHJhaW5lZF9p',
      'bnRyYT0wIGJmcmFtZXM9OCBiX3B5cmFtaWQ9MiBiX2FkYXB0PTIgYl9iaWFzPTAgZGlyZWN0PTMgd2VpZ2h0Yj0xIG9wZW5fZ29w',
      'PTAgd2VpZ2h0cD0yIGtleWludD0yNTAga2V5aW50X21pbj01IHNjZW5lY3V0PTQwIGludHJhX3JlZnJlc2g9MCByY19sb29rYWhl',
      'YWQ9NjAgcmM9Y3JmIG1idHJlZT0xIGNyZj01MS4wIHFjb21wPTAuNjAgcXBtaW49MCBxcG1heD02OSBxcHN0ZXA9NCBpcF9yYXRp',
      'bz0xLjQwIGFxPTE6MS4wMACAAAAALmWIgQACX/577gT7h2dlAFIILvW8EmHlNvNlqo6DM2gAAHeApLV7EynRekAABDUAAAAKQZoI',
      'jYh//wAM+AAAAApBnhBHEEP/AFfBAAAACgGeGCaIf/8AW0AAAAAKAZ4YbUh//wBbQQ==',
    ].join(''),
    'base64',
  ),
);
