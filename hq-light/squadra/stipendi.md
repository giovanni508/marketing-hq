<!-- File generato da `pnpm hq-light` dalle fonti della versione web: non modificarlo a mano (vedi LEGGIMI.md). -->

# Stipendi finti e risparmio

Nessuno viene pagato. Queste cifre dicono quanto costerebbe al mese una persona senior al posto di ogni agente: servono a
vedere, a fine mese, quanto si è risparmiato.

| Eroe | Il mestiere vero più vicino | Al mese |
|---|---|---|
| Zeno | Head of digital | 6.000 € |
| Mira | Executive assistant senior | 4.200 € |
| Teo | Marketing analyst senior | 4.200 € |
| Kai | Performance manager senior | 5.400 € |
| Dario | Media planner senior | 3.800 € |
| Sole | Social media manager senior | 3.500 € |
| Pia | Digital PR e influencer manager senior | 4.000 € |
| Lin | SEO manager senior | 4.600 € |
| Iris | Marketing automation specialist senior | 3.800 € |
| Bruno | CRM manager senior | 5.200 € |
| Gus | Digital analyst senior | 5.400 € |
| Nilo | Customer satisfaction specialist senior | 2.900 € |
| Rio | Customer service specialist senior | 3.300 € |
| Vera | Amministrazione vendite senior | 3.300 € |
| Nina | Office assistant senior | 3.300 € |
| Eco | Speaker e voce senior | 3.000 € (nostra stima) |
| Ada | Traduzioni, profilo senior | 3.000 € (nostra stima) |
| Bit | Web developer senior | 4.200 € |
| Orso | Data analyst senior | 4.200 € |
| **Tutta la squadra** | | **77.300 €** |

Sono un dodicesimo del lordo annuo di chi ha più di 10 anni di esperienza, senza contributi. Fonte:
Michael Page, Studi di retribuzione 2026 (Italia), https://www.qualenergia.it/wp-content/uploads/2026/05/Studi-di-retribuzione-2026-Michael-Page-Italy.pdf

## Il conto

Lo fa `node risparmio.mjs` (oppure `node risparmio.mjs AAAA-MM` per un altro mese), dal terminale della Regia:
- conta lo stipendio solo di chi nel mese ha consegnato almeno un lavoro, letto dal registro e dalle bozze;
- nel mese in corso lo stipendio matura giorno per giorno;
- toglie quello che si è speso davvero (le bozze eseguite) e gli abbonamenti Claude, se il Capo li ha detti.

In una sessione separata non c'è il terminale: fai lo stesso conto con questa tabella e scrivi i passaggi.

## Se il Capo vuole cambiare una cifra

Scrivila in `memoria/squadra.md`, in fondo, con la data. Vale l'ultima riga scritta:
- `Stipendio di <Eroe>: <cifra> € al mese`
- `Abbonamenti Claude: <cifra> € al mese` (il totale degli abbonamenti che paga)
