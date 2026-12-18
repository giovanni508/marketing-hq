import { crc32 } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { detectTextKind, extractText, type LocalFsDrive } from '../src/index.ts';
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
