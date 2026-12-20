import { parseAgenziaSlug } from '@/lib/collega-comando';
import { collegaScriptResponse } from '@/lib/collega-script';

export const dynamic = 'force-dynamic';

/**
 * Lo script PowerShell che collega il computer di una persona a HQ Lab (`irm <app>/collega.ps1 | iex`, decisione 358).
 * Pubblico di proposito: contiene solo l'indirizzo del progetto, la chiave publishable e l'indirizzo dell'app, cioè
 * quello che il browser riceve già. `?agenzia=<slug>` è facoltativo e validato; mai dati della persona.
 */
export function GET(req: Request): Response {
  const agenzia = parseAgenziaSlug(new URL(req.url).searchParams.get('agenzia'));
  const { status, body } = collegaScriptResponse(
    {
      NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
      NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
      HQ_APP_URL: process.env.HQ_APP_URL,
    },
    agenzia,
  );
  return new Response(body, {
    status,
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}
