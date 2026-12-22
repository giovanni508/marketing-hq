/**
 * Materiale inventato per far muovere l'Officina nella simulazione e nella demo (decisione 508): una ricerca con le sue
 * fonti e una landing che si compone. Domini `.example`, nessun dato vero.
 */
export interface DemoSearch {
  query: string;
  /** La pagina poi letta per intero. */
  page: string;
  /** Il risultato dello strumento WebSearch, nel formato vero. */
  content: string;
  links: Array<{ title: string; url: string }>;
}

export function demoSearch(slug: string): DemoSearch {
  const topic = slug === 'bruce-wayne' ? 'concorrenti della zona' : 'landing di prova gratuita';
  const links = [
    { title: 'Guida (esempio)', url: 'https://guida.example/landing-prova-gratuita' },
    { title: 'Concorrente (esempio)', url: 'https://palestra-vicina.example/prova' },
  ];
  return {
    query: topic,
    page: 'https://palestra-vicina.example/prova',
    content: `Web search results for query: "${topic}"\n\nLinks: ${JSON.stringify(links)}`,
    links,
  };
}

const escapeHtml = (s: string): string =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c);

export function demoLanding(client: string, revised = false): string {
  const name = escapeHtml(client);
  const title = revised ? 'Poco tempo? Bastano 45 minuti vicino a casa' : `Siamo ${name}, i migliori in zona`;
  return `<!doctype html>
<html lang="it">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Prova gratuita – ${name}</title>
<style>
body{margin:0;font-family:system-ui,sans-serif;color:#14213d;background:#fdfaf5}
section{padding:40px 24px;max-width:720px;margin:0 auto}
h1{font-size:34px;line-height:1.15}
.bottone{display:inline-block;padding:14px 22px;border-radius:10px;background:#e4572e;color:#fff;text-decoration:none}
</style>
</head>
<body>
<section>
<h1>${title}</h1>
<p>La prima settimana è gratis, con un coach che ti segue.</p>
<a class="bottone" href="#prenota">Prenota la prova</a>
</section>
<section>
<h2>Come funziona</h2>
<ol><li>Scegli l'orario</li><li>Ti alleni con il coach</li><li>Decidi se restare</li></ol>
</section>
<section id="prenota">
<h2>Prenota</h2>
<p>Lascia nome e telefono: ti richiamiamo entro un giorno.</p>
</section>
</body>
</html>`;
}
