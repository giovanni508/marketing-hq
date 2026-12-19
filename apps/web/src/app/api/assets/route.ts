import { readdir } from 'node:fs/promises';
import { join } from 'node:path';

export const dynamic = 'force-dynamic';

/**
 * Elenco degli asset che arrivano dal 3D (`public/models`, `public/images`).
 * Serve a caricare i GLB e le immagini solo se esistono, senza richieste 404.
 */
export async function GET() {
  const root = join(process.cwd(), 'public');
  const list = async (dir: string): Promise<string[]> => {
    const items = await readdir(join(root, dir), { withFileTypes: true }).catch(() => []);
    const out: string[] = [];
    for (const it of items) {
      if (it.name.startsWith('.')) continue;
      if (it.isDirectory()) out.push(...(await list(`${dir}/${it.name}`)));
      else out.push(`/${dir}/${it.name}`);
    }
    return out;
  };
  const files = [...(await list('models')), ...(await list('images'))];
  return Response.json({ files });
}
