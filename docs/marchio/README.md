# Il marchio di HQ Lab

![Il marchio di HQ Lab: logo, colori, caratteri ed esempi](tavola.png)

**L'idea.** Una H scavata nella roccia. La tacca in alto sono le porte, l'arco in basso è la Caverna, il cerchio è la luce accesa: dentro c'è sempre qualcuno al lavoro.

## Quale file usare

I disegni sono in `svg/` (si ingrandiscono senza perdere qualità), le immagini pronte in `png/`.

| Dove va | File |
|---|---|
| Sito, presentazione, documento su fondo chiaro | `orizzontale` |
| Lo stesso su fondo scuro | `orizzontale-notte` |
| Spazio quadrato o stretto | `verticale`, `verticale-notte` |
| Dove il nome c'è già (profilo social, barra di un'app) | `simbolo`, `simbolo-notte` |
| Sotto i 32 pixel | `simbolo-piccolo`, `simbolo-piccolo-notte` |
| Icona di un'app | `icona-app`; `icona-app-piena` se gli angoli li taglia il telefono |
| Stampa a un colore, timbro, incisione | i file che finiscono in `-nero` e `-bianco` |
| Sfondo | `trama` |
| Copertina e anteprima dei link | `copertina`, `anteprima-link` |

## Spazio e misure

- **Spazio attorno:** almeno quanto è largo il cerchio della luce, su tutti i lati.
- **Misura minima a schermo:** logo orizzontale alto 24 pixel, simbolo 16 pixel (con il file piccolo).
- **Misura minima in stampa:** logo orizzontale largo 25 mm, simbolo 6 mm.

## Colori

| Nome | HEX | RGB | CMYK indicativo | A cosa serve |
|---|---|---|---|---|
| Caverna | `#0a0c1c` | 10, 12, 28 | 64, 57, 0, 89 | Fondo principale; logo su fondo chiaro |
| Roccia | `#1a203d` | 26, 32, 61 | 57, 48, 0, 76 | Lastre, icona dell'app |
| Nebbia | `#eef0fb` | 238, 240, 251 | 5, 4, 0, 2 | Testo e logo su fondo scuro |
| Luce | `#ffc163` | 255, 193, 99 | 0, 24, 61, 0 | La luce del simbolo; nell'app, ciò che tocca a te |
| Acqua | `#5ce8d5` | 92, 232, 213 | 60, 0, 8, 9 | Nell'app, chi sta lavorando; mai nel logo |

I valori CMYK sono calcolati, non provati in stampa: chiedi sempre una prova colore alla tipografia. Il colore Luce non va usato per scritte su bianco: non si leggono.

## Caratteri

- **Titoli:** Saira, larghezza 114%, peso 600.
- **Testi:** Geist.

Tutti e due hanno licenza libera (SIL Open Font License). La scritta «HQ Lab» invece è disegnata apposta: non si riscrive con un carattere, si usa il file.

## Da non fare

- Allungare, inclinare o ruotare il logo.
- Cambiare i colori o spegnere la luce, tranne nelle versioni a un colore.
- Aggiungere ombre, contorni o sfumature.
- Spostare o ridimensionare il simbolo rispetto alla scritta.
- Metterlo su una foto affollata: scegli una zona calma, oppure usa l'icona con il suo fondo.

## Prima di usarlo in pubblico

Nessuno ha ancora controllato se esistono marchi registrati simili. Prima di registrarlo, o di usarlo in una campagna, serve una ricerca di anteriorità.

## Per chi lavora sul codice

- I file in `svg/` sono gli originali. Se cambiano: `node scripts/make-icons.mjs` da `apps/web` rifà icone, `favicon.ico`, icona di Windows, anteprima dei link e PNG.
- Nell'app il logo è `apps/web/src/components/logo.tsx`; una prova controlla che sia uguale agli originali.
- L'icona del programma per computer si disegna da sola in `apps/computer/src/icons.ts`.
- Le lettere sulle porte di ferro vengono da `svg/scritta.svg`: `assets/3d/scripts/render_porte.py`, poi `node apps/web/scripts/porte.mjs`.
