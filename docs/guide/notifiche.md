# Notifiche sul telefono (e sul computer)

HQ Lab può avvisarti anche con l'app chiusa. Costa 0 €: usa il Web Push standard, e i servizi push dei browser (Google, Apple, Mozilla) sono gratuiti.

Ti avvisa quando:

1. una **bozza aspetta la tua decisione** (il Capo; il Manager assegnato solo per le bozze che non sono spese o pubblicazioni);
2. un **agente ti fa una domanda o segnala un problema** in chat (chi opera su quel cliente);
   (rientra qui anche un **lavoro che non è partito** perché nessun computer idoneo era acceso: lo ricevi se lo avevi lanciato tu, oppure, per i lavori programmati, se sei il Capo);
3. un **ordine a Zeno finisce** (solo a chi lo ha dato);
4. **qualcuno ti menziona** in chat.

L'avviso dice solo il tipo e il cliente, per esempio «Bozza da decidere · Palestra Demo Pilota». Mai il testo di una bozza, di una recensione o di un messaggio: passa dai server di Google/Apple/Mozilla (cifrato, ma fuori da casa tua), quindi non porta contenuto. Toccandolo si apre la pagina giusta dell'app.

## Accenderle (ognuno per sé)

1. Apri **Team** nell'app. Nel riquadro **Notifiche sul telefono** tocca **Attiva le notifiche** e consenti quando il browser lo chiede. Non si attivano mai da sole.
2. Scegli **quali ricevere** (bozze, domande e problemi, ordini a Zeno, menzioni) e, se vuoi, il **silenzio notturno** (ora di Roma; gli avvisi in quelle ore **vengono scartati**, non arrivano dopo: li trovi comunque nell'app).
3. **Invia una prova** per controllare che arrivi.
4. Per spegnerle: **Spegni su questo dispositivo**. Anche **Esci** dall'app toglie le notifiche da quel dispositivo.

Per non riempire il telefono, gli avvisi dello stesso tipo e cliente si raggruppano: la prima arriva subito, le altre in una sola ogni 5 minuti («3 bozze da decidere · Palestra Demo Pilota»).

### iPhone e iPad

Le notifiche funzionano **solo con l'app aggiunta alla schermata Home** (iOS 16.4 o successivo). In Safari: **Condividi → Aggiungi alla schermata Home**, poi apri HQ Lab dall'icona e attiva le notifiche da lì. In una scheda di Safari il pulsante non è disponibile e l'app lo spiega.

### Android e computer

Funzionano in Chrome, Edge e Firefox, anche senza installare l'app (installarla aiuta a riceverle quando il browser è chiuso).

## Chiavi VAPID (il segreto)

Servono due chiavi: la **pubblica** va al browser, la **privata** è un segreto del server.

- **Sul tuo computer (anteprima)**: non devi fare niente. Al primo avvio il server crea le chiavi in `workspace/vapid.json` (cartella dei dati simulati, fuori da git). Se cancelli il file (o la cartella dei dati) le chiavi si rifanno e ogni persona deve toccare di nuovo **Attiva le notifiche**: l'app vede che l'iscrizione vecchia non vale più e la rifà.
- **In produzione**: genera una coppia nuova con `pnpm --filter @hq/web push:keys` e mettila nei **segreti** del server come variabili d'ambiente: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (un contatto vero, `mailto:…` o `https://…`: Apple lo controlla). Mai in un file del repository, nel database, in una chat. `HQ_PUSH=off` spegne le notifiche.

Se le variabili ci sono ma sono sbagliate, le notifiche restano spente (con un avviso nel log) invece di usare chiavi diverse.

## Come provarle

Il service worker (`apps/web/public/sw.js`) si registra **solo nella versione di produzione**. Due strade:

```
# 1. build di produzione (la strada normale)
pnpm --filter @hq/web build
pnpm --filter @hq/web start        # http://localhost:3100

# 2. sviluppo, con l'eccezione per localhost
NEXT_PUBLIC_HQ_PUSH_DEV=1 pnpm --filter @hq/web dev
```

`localhost` conta come sicuro per le notifiche, non serve https. Poi: accedi, **Team → Attiva le notifiche → Invia una prova**. Per vedere una notifica vera: da un altro profilo scrivi in chat menzionando la persona (`@Giovanni`), oppure fai arrivare una bozza.

Per provarle da un **telefono** serve un indirizzo `https` raggiungibile dal telefono (un tunnel o il server in produzione): il telefono non considera sicuro l'indirizzo del tuo computer sulla rete di casa.

Se il browser dice «permesso negato» lo hai bloccato una volta: riattivalo dalle impostazioni del sito (lucchetto accanto all'indirizzo) o del telefono.

## Cosa sapere

- Gli avvisi partono dal server di HQ Lab: avvisa solo mentre il server gira (in anteprima, finché il computer e l'app sono accesi).
- Se accedi con un altro account dallo stesso browser e attivi le notifiche, quel dispositivo passa al nuovo account: la persona di prima smette di riceverle lì.
- Funzionano solo con i servizi push dei browser (Chrome, Edge, Firefox, Safari): altri indirizzi vengono rifiutati.
- La prova si può fare una volta ogni 30 secondi (10 all'ora).
- Ogni persona vede e gestisce solo i propri dispositivi. Se un dispositivo non esiste più, il servizio push risponde 404/410 e HQ Lab lo toglie da solo.
- Quanto ai dati: nel database stanno solo l'indirizzo di consegna del dispositivo e le sue chiavi pubbliche (il browser le ha già date al servizio push) e le tue scelte. Mai la chiave privata.
