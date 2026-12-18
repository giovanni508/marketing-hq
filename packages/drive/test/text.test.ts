import { crc32, deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TEXT_LIMITS,
  detectTextKind,
  extractText,
  GoogleDriveClient,
  type LocalFsDrive,
  type TextLimits,
} from '../src/index.ts';
import { FakeGoogleApi } from './fake-google-api.ts';
import { makeDrive } from './helpers.ts';

/** Zip "stored" (senza compressione) minimale: basta a costruire un .docx valido per mammoth. */
function zip(files: Record<string, string>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const nameBuf = Buffer.from(name);
    const data = Buffer.from(text);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc >>> 0, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    locals.push(local, nameBuf, data);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(crc >>> 0, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  }
  const centralBuf = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralBuf, end]);
}

function makeDocx(text: string): Buffer {
  return zip({
    '[Content_Types].xml':
      '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    '_rels/.rels':
      '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    'word/document.xml': `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`,
  });
}

function makePdf(text: string): Buffer {
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    '',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  const stream = `BT /F1 18 Tf 20 100 Td (${text}) Tj ET`;
  objs[3] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(out, 'latin1');
}

describe('estrazione del testo', () => {
  it('riconosce il tipo da nome e mime', () => {
    expect(detectTextKind('a.md', 'application/octet-stream')).toBe('text');
    expect(detectTextKind('a', 'application/pdf')).toBe('pdf');
    expect(detectTextKind('a.DOCX', '')).toBe('docx');
    expect(detectTextKind('a.png', 'image/png')).toBe('unsupported');
  });

  it('docx reale', async () => {
    const text = await extractText({
      name: 'brief.docx',
      mimeType: '',
      bytes: makeDocx('Brief del cliente: palestra a Torino'),
    });
    expect(text).toBe('Brief del cliente: palestra a Torino');
  });

  it('pdf reale', async () => {
    const text = await extractText({
      name: 'listino.pdf',
      mimeType: 'application/pdf',
      bytes: makePdf('Listino prezzi 2027'),
    });
    expect(text).toContain('Listino prezzi 2027');
  });

  it('file corrotto: errore chiaro, non un crash', async () => {
    await expect(
      extractText({ name: 'x.pdf', mimeType: 'application/pdf', bytes: new Uint8Array([1, 2, 3]) }),
    ).rejects.toMatchObject({ code: 'unsupported' });
  });

  it('LocalFsDrive.readText legge docx e pdf dal disco', async () => {
    const d: LocalFsDrive = makeDrive();
    const root = await d.createSharedRoot('C');
    const docx = await d.simulateUpload({
      parentId: root.id,
      name: 'tono.docx',
      content: makeDocx('Tono di voce diretto'),
      uploadedBy: 'x',
    });
    const pdf = await d.simulateUpload({
      parentId: root.id,
      name: 'brand.pdf',
      content: makePdf('Palette blu'),
      uploadedBy: 'x',
    });
    expect(await d.readText(docx.id)).toBe('Tono di voce diretto');
    expect(await d.readText(pdf.id)).toContain('Palette blu');
  });
});

/** Zip con una sola voce compressa (deflate) e dimensione decompressa dichiarata a piacere (anche falsa). */
function deflatedZip(name: string, data: Buffer, declaredSize: number): Buffer {
  const nameBuf = Buffer.from(name);
  const comp = deflateRawSync(data);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(comp.length, 18);
  local.writeUInt32LE(declaredSize, 22);
  local.writeUInt16LE(nameBuf.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(comp.length, 20);
  central.writeUInt32LE(declaredSize, 24);
  central.writeUInt16LE(nameBuf.length, 28);
  central.writeUInt32LE(0, 42);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(46 + nameBuf.length, 12);
  end.writeUInt32LE(30 + nameBuf.length + comp.length, 16);
  return Buffer.concat([local, nameBuf, comp, central, nameBuf, end]);
}

describe('estrazione del testo: limiti sui file non fidati', () => {
  const small: TextLimits = { ...DEFAULT_TEXT_LIMITS, maxUnzippedBytes: 1024 * 1024, maxChars: 50 };

  it('zip bomb in un .docx: si ferma decomprimendo, anche se le dimensioni dichiarate mentono', async () => {
    const bomb = deflatedZip('word/document.xml', Buffer.alloc(8 * 1024 * 1024, 0x61), 100);
    expect(bomb.length).toBeLessThan(64 * 1024);
    const docx = { name: 'bomba.docx', mimeType: '', bytes: bomb };
    let called = false;
    const extractors = {
      pdf: async () => '',
      docx: async () => {
        called = true;
        return '';
      },
    };
    await expect(extractText(docx, extractors, small)).rejects.toMatchObject({
      code: 'unsupported',
      message: expect.stringMatching(/decompresso/),
    });
    expect(called).toBe(false);
  });

  it('un .docx normale passa il controllo', async () => {
    const text = await extractText(
      { name: 'ok.docx', mimeType: '', bytes: makeDocx('Tono di voce') },
      undefined,
      small,
    );
    expect(text).toBe('Tono di voce');
  });

  it('file oltre la dimensione massima: errore chiaro, senza analizzarlo', async () => {
    const limits = { ...DEFAULT_TEXT_LIMITS, maxSourceBytes: 10 };
    await expect(
      extractText(
        { name: 'grande.txt', mimeType: 'text/plain', bytes: Buffer.alloc(11, 0x61) },
        undefined,
        limits,
      ),
    ).rejects.toMatchObject({ code: 'unsupported', message: expect.stringMatching(/troppo grande/) });
  });

  it('testo lunghissimo: troncato con avviso', async () => {
    const text = await extractText(
      { name: 'lungo.md', mimeType: 'text/markdown', bytes: Buffer.alloc(500, 0x61) },
      undefined,
      small,
    );
    expect(text?.startsWith('a'.repeat(50))).toBe(true);
    expect(text).toMatch(/testo troncato/);
    expect(text?.length).toBeLessThan(200);
  });

  it('Google Drive: un file troppo grande non si scarica nemmeno', async () => {
    const fake = new FakeGoogleApi();
    const root = fake.addFolder('Cliente', null);
    const big = fake.addFile('enorme.pdf', root.id as string, 'application/pdf', 'x', {
      size: String(500 * 1024 * 1024),
    });
    const client = new GoogleDriveClient({ drive: fake.api });
    await expect(client.readText(big.id as string)).rejects.toMatchObject({ code: 'unsupported' });
    expect(fake.calls.some((c) => c.method === 'files.get' && c.params.alt === 'media')).toBe(false);
  });
});
