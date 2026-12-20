import { execFile } from 'node:child_process';

/**
 * Apre un indirizzo nel browser di sistema (Windows, macOS, Linux). Nessuna shell: `rundll32` su Windows, `open` su
 * macOS, `xdg-open` altrove. Non fallisce mai (se il browser non parte la persona copia l'indirizzo a mano).
 */
export function openSystemUrl(url: string, platform: NodeJS.Platform = process.platform): Promise<void> {
  if (!/^https?:\/\//i.test(url)) return Promise.resolve();
  const [file, args]: [string, string[]] =
    platform === 'win32'
      ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
      : platform === 'darwin'
        ? ['open', [url]]
        : ['xdg-open', [url]];
  return new Promise((resolve) => {
    execFile(file, args, { windowsHide: true }, () => resolve());
  });
}
