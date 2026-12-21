# Gestione inserzioni nel browser: URL, etichette, procedure

Per Dario il browser è un **ripiego**: si usa solo quando il connettore non può (strumento non ancora attivo sull'account, permesso mancante, regola MCP di Meta, budget non verificato). Per Tony è la via per caricare il pacchetto intero in pausa (Procedura 4): il connettore crea solo la campagna. URL ed etichette qui sotto sono **indicativi e DA VERIFICARE dal vivo**: l'interfaccia di Meta cambia spesso e dipende dalla lingua del profilo. Per questo le etichette del piano si copiano dalla pagina in ogni run che prepara la bozza.

## Domini

- Ammessi: `adsmanager.facebook.com` (Gestione inserzioni) e `business.facebook.com` (a volte reindirizza a `business.facebook.com/adsmanager/...`).
- **Non** `www.facebook.com` né `*.facebook.com`. Se la pagina finisce su `www.facebook.com/login` o su un controllo di sicurezza, la run si ferma con `needs_input`: "Accedi a adsmanager.facebook.com nel profilo del browser e rilancia". Le password e i codici li inserisce solo la persona, con `pnpm hq:computer browser apri adsmanager.facebook.com`.

## URL utili (DA VERIFICARE)

| Cosa | URL |
|---|---|
| Elenco annunci filtrato su uno | `https://adsmanager.facebook.com/adsmanager/manage/ads?act=<numero>&selected_ad_ids=<id annuncio>` |
| Elenco gruppi filtrato | `https://adsmanager.facebook.com/adsmanager/manage/adsets?act=<numero>&selected_adset_ids=<id gruppo>` |
| Modifica di un gruppo (ABO) | `https://adsmanager.facebook.com/adsmanager/manage/adsets/edit?act=<numero>&selected_adset_ids=<id gruppo>` |
| Modifica di una campagna (CBO) | `https://adsmanager.facebook.com/adsmanager/manage/campaigns/edit?act=<numero>&selected_campaign_ids=<id campagna>` |

`act=` vuole il numero **senza** `act_`. Se gli URL `…/edit` non funzionano, si apre l'elenco filtrato e si clicca «Modifica» sulla riga (un passo `click` in più).

## Etichette indicative (italiano / inglese)

| Elemento | Italiano | Inglese |
|---|---|---|
| Interruttore della riga | «Attiva/disattiva» (ruolo `switch`): vedi l'avviso sotto | «On/Off» toggle |
| Stato in pausa | «In pausa», «Disattivata» | «Paused», «Off» |
| Colonna dello stato | «Pubblicazione»: «Attiva», «Disattivata» | «Delivery»: «Active», «Off» |
| Campo del budget del gruppo | «Budget giornaliero» | «Daily budget» |
| Budget della campagna | «Budget della campagna Advantage» | «Advantage campaign budget» |
| Pulsante finale | «Pubblica» | «Publish» |
| Modifica della riga | «Modifica» | «Edit» |

Valori in euro nel formato della lingua del profilo: `24,00` in italiano, `24.00` in inglese.

**Avviso sugli interruttori.** La guardia rifiuta un passo `click`, `select` o `submit` il cui elemento contiene «Attiva», «Riattiva», «Boost», «Metti in evidenza», «Promuovi», «Sponsorizza» o «Aumenta budget» (`META_ACTIVATION` in `packages/core/src/runner/spend-check.ts`). Un interruttore il cui nome letto dallo snapshot è «Attiva/disattiva» viene quindi rifiutato, anche se il clic spegne. Usa il nome che dice lo stato («Disattivata», «In pausa»), se la pagina lo dà; altrimenti il piano non è eseguibile: connettore o bozza manuale, con la ragione nel `rationale`.

## Procedura 1 · Leggere le etichette (run che prepara la bozza)

1. `browser_navigate` all'URL filtrato sull'oggetto.
2. `browser_snapshot`: trova la riga giusta (nome e id), il valore attuale del budget o lo stato, il nome esatto dell'interruttore, del campo e del pulsante finale.
3. Clic solo di navigazione (schede, menu, «Modifica» se serve per vedere il campo). Mai «Pubblica», «Salva», interruttori o campi del budget: la guardia li nega.
4. Copia nel piano ruolo e nome esatti. Se l'interruttore non ha nome, o ci sono più righe con lo stesso nome, il piano non è eseguibile: scrivilo nel `rationale` e lascia la bozza manuale.

## Procedura 2 · Mettere in pausa un annuncio (piano)

```json
{
  "domain": "adsmanager.facebook.com",
  "effect": "Mette in pausa l'annuncio «V2 · Video 15s» (id 120210000000000412) dell'account act_1234567890",
  "steps": [
    { "kind": "open", "url": "https://adsmanager.facebook.com/adsmanager/manage/ads?act=1234567890&selected_ad_ids=120210000000000412", "expect": { "urlPrefix": "https://adsmanager.facebook.com/adsmanager/manage/ads", "textIncludes": "V2 · Video 15s" } },
    { "kind": "click", "target": "<nome dell'interruttore letto dallo snapshot, senza «Attiva»>", "expect": { "textIncludes": "V2 · Video 15s" } }
  ]
}
```

Dopo l'ultimo passo, `browser_snapshot`: la colonna dello stato deve dire «Disattivata». Uno screenshot finale va nel Drive del cliente.

## Procedura 3 · Cambiare il budget giornaliero (piano, prima le riduzioni)

Per ogni modifica, nell'ordine delle `modifiche[]`: apri la modifica dell'oggetto, compila il campo con il nuovo valore controllando che la pagina mostri il valore attuale, pubblica.

```json
{
  "domain": "adsmanager.facebook.com",
  "effect": "Budget giornalieri: gruppo 45–60 da 20,00 € a 16,00 €, poi gruppo 25–45 da 20,00 € a 24,00 €",
  "steps": [
    { "kind": "open", "url": "https://adsmanager.facebook.com/adsmanager/manage/adsets/edit?act=1234567890&selected_adset_ids=120210000000000102", "expect": { "textIncludes": "[HQ] 45–60 · 5 km" } },
    { "kind": "fill", "target": "Budget giornaliero", "value": "16,00", "expect": { "textIncludes": "20,00" } },
    { "kind": "click", "target": "Pubblica", "expect": { "textIncludes": "16,00" } },
    { "kind": "open", "url": "https://adsmanager.facebook.com/adsmanager/manage/adsets/edit?act=1234567890&selected_adset_ids=120210000000000101", "expect": { "textIncludes": "[HQ] 25–45 · 5 km" } },
    { "kind": "fill", "target": "Budget giornaliero", "value": "24,00", "expect": { "textIncludes": "20,00" } },
    { "kind": "click", "target": "Pubblica", "expect": { "textIncludes": "24,00" } }
  ]
}
```

- `expect.textIncludes` del passo `fill` è il valore attuale: se qualcuno l'ha cambiato dopo l'approvazione, la guardia si ferma.
- Se compare un dialogo di conferma, il piano ha un passo `confirm_dialog` subito dopo «Pubblica».
- Massimo 50 passi per piano: circa 15 modifiche.
- Campagna con CBO: si usa l'URL della campagna e il campo del budget della campagna, mai anche quello dei gruppi.

## Procedura 4 · Tony: caricare il pacchetto in pausa (piano)

Azione `caricamento-campagna-pausa`. Il piano crea campagna, gruppi e annunci e carica le creatività approvate: **tutto in pausa**. Ordine tipico (etichette DA VERIFICARE, si copiano dalla pagina):

1. `open` `https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=<numero>` (expect «Campagne»).
2. `click` «Crea» → `click` sull'obiettivo («Contatti», «Vendite», «Traffico», «Notorietà», «Interazione») → `click` «Continua».
3. `fill` «Nome della campagna» = `nome_campagna` (identico, inizia con `[HQ]`).
4. Il passo che lascia la campagna in pausa: interruttore o menu di stato con il nome «Disattivata» o «In pausa» (vedi l'avviso sopra).
5. `click` «Avanti» → per ogni gruppo: `fill` del nome, `fill` «Budget giornaliero» con il valore scritto in `struttura` (mai uno inventato), pubblico e posizionamenti come in `struttura`.
6. Per ogni annuncio: `click` «Aggiungi contenuti multimediali» → `upload` (un file per passo, percorso locale del file approvato) → `fill` «Testo principale», «Titolo», «Descrizione» identici all'approvato → `select` dell'invito all'azione.
7. `submit` «Pubblica», con `expect.textIncludes` uguale allo stato di pausa («Disattivata»).

Controlli della guardia sul piano (`metaBrowserPlanIssues`): `effect` contiene "pausa"; almeno un passo con «pausa», «paused», «disattivat…» o «spent…» nell'elemento o nel valore; nessun passo che attiva o promuove. Se la pagina chiede un dato che `struttura` non ha, il piano si ferma lì: niente valori di ripiego. Dopo «Pubblica», snapshot dell'elenco: campagna, gruppi e annunci devono risultare in pausa; se qualcosa è attivo, non si tocca: alert urgente al Capo.

## Durante l'esecuzione

- Un passo alla volta. `browser_snapshot` prima di ogni clic o compilazione: la guardia vuole il `ref` dell'ultimo snapshot.
- La pagina non corrisponde a `expect`: ti fermi. La bozza va in "da verificare" (se un passo con effetti è già stato fatto) o "non eseguita".
- Mai riprovare un passo con effetti.
- Alla fine: snapshot dell'elenco con il valore nuovo e screenshot nel Drive del cliente.

## Rischi noti

- Interfaccia che cambia e etichette che dipendono dalla lingua: si rileggono ogni volta.
- Interruttori senza nome o righe duplicate: la guardia nega un `ref` ambiguo.
- Ads Manager è lento: una pagina non ancora caricata non mostra `expect.textIncludes`.
- 2FA e controlli di sicurezza fermano la run.
