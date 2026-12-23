# Il social da cima a fondo nella web (decisione 555)

**Obiettivo.** Un mese di social con quattro clic di una persona; tutto il resto lo fanno gli agenti e HQ:
1. ok al piano editoriale (Approvazioni, Capo o Manager del cliente);
2. «Il cliente ha detto sì» oppure «Vuole modifiche» con le sue parole;
3. ok alla spesa di immagini e reel (Capo);
4. ok ai post finiti, uno per uno o tutti insieme (Capo): da lì si programmano da soli su Facebook e Instagram.

## Cosa mancava (verificato il 23/12/2026)
- Nessuno, fuori dai test, chiama `social.addVersion` o `social.transition`: il piano approvato non salva le uscite e resta in `draft`.
- In produzione nessuno pubblica: l'unica `MetaAdsPort` è quella finta. Il job `publish` e `schedulePlanPublications` non sono collegati.
- `visual-e-caption`, `produzione-reel`, `pubblicazione-fb-ig` sono `coming_soon`.

## Come si pubblica: pianificatore social di GoHighLevel
- Operazioni del connettore (catalogo letto il 23/12): `get-account` (lettura), `search-users` (lettura, vuole `companyId`; `get-user-by-location` non esiste nel catalogo), `upload-media-content` (`params.body.file = {fileName, mimeType, base64}`, massimo 25 MB, risposta `{fileId, url}`), `create-post` (`params.body = {accountIds[], summary, media[{url, type}], status: "scheduled", scheduleDate, type: "post"|"story"|"reel", userId}`, risposta 201 `{success, results}`), `get-post` (lettura).
- Un solo `create-post` va su Facebook e Instagram insieme. Instagram vuole sempre un file; le storie non hanno testo; un reel ha un solo video.
- **I file.** Claude scrive un segnaposto, l'hook `PreToolUse` lo scambia (`updatedInput`): `base64: "hq:file:<id Drive>"` diventa il contenuto del file, `url: "hq:upload:<n>"` diventa l'indirizzo restituito dal caricamento n. Provato con Claude vero e un connettore finto: 0,6 e 6 MB arrivano interi, il `tool_input` del `PostToolUse` è quello scambiato, il contesto di Claude non cresce, 6 secondi in tutto.

## Regole
- Le bozze dei post le compone HQ, senza Claude: testo, file, data e canali sono quelli approvati. Claude si limita a fare le chiamate, identiche.
- Sempre `status: "scheduled"` con la data del piano, mai `published`. Solo account agganciati al cliente.
- Una data già passata non si programma: la persona sceglie la nuova.
- Senza account social agganciati il post resta da fare a mano: immagini, testo da copiare, data, «L'ho fatta a mano».
- Il job `publish` (decisione 73) resta nel core ma non è la via della web.

## Passi del piano (`social_plans.status`)
| Quando | Chi | Cosa succede |
|---|---|---|
| ok alla bozza `piano-editoriale` | Capo o Manager del cliente | versione nuova con le uscite; `internal_review` → `internal_approved` → `client_review` |
| «Vuole modifiche» | Capo o Manager | `client_changes_requested`; Sole riparte con le parole del cliente e rivede solo quei punti |
| «Il cliente ha detto sì» | Capo o Manager | `client_approved` → `production`; partono Sole (`visual-e-caption`) e, se ci sono reel, Pia (`produzione-reel`) con il piano approvato |
| file pronti (`draft.executed`) | HQ | una bozza `pubblica-post` per ogni uscita pronta; quando ci sono tutte, `content_review` |
| ultimo post deciso | Capo | `content_approved` → `publishing` |
| post programmato | HQ | `social_posts` con l'id di GoHighLevel |

## Lavori
1. **Guardia**: `guard/call-files.ts` (segnaposto, scambio, confronto), hook, regole, prova d'esito. Una scrittura è «incerta» solo se è partito il `create-post`.
2. **Chiamata attesa**: `summary` = testo, `scheduleDate` = data, file e canali uguali a ciò che si vede; regole di `create-post` e `upload-media-content`.
3. **Contratti e manifest** (1.14.0): schema di `piano-editoriale`, `visual-e-caption` con un prompt per immagine, `produzione-reel`, `pubblica-post`; voci del piano con hashtag e materiali.
4. **Immagini**: lettori di `visual-e-caption` e `produzione-reel`; le foto del cliente si ritagliano nel formato, senza MuAPI e senza spesa.
5. **`social/month.ts`**: i passaggi della tabella, i lavori, le bozze dei post, `social_posts`.
6. **Account social** con «Rileva account»: Facebook, Instagram e utente di GoHighLevel, in sola lettura; parte da solo dopo il sì del cliente.
7. **Server web e simulazione**: `getSocialMonths`, `recordClientDecision`, `reschedulePost`, finti, scenario.
8. **Interfaccia**: scheda «Social» del cliente, voce in «Da fare», anteprima del post, «Approva tutti».
9. **Reel**: montaggio con ffmpeg (scene, testi a schermo, formato), se c'è sul computer; altrimenti la persona sceglie il file finito da Drive.
10. **Controllo dopo la data** (fatto, decisione 569): `get-post` ogni quarto d'ora dal computer HQ, non nel report settimanale; il piano passa a `published`.
11. **Light** (fatto, decisione 570): la guardia compone la chiamata dalla bozza approvata, registro contro i doppioni, `scarica.mjs` per i file, quattro sì tenuti dalla Regia.
12. **Prove**: unità, database, scenario simulato, giro con Claude vero sul GoHighLevel finto, interfaccia da computer e telefono.

Prima pubblicazione vera: solo con l'ok di Giovanni, su un account di prova.
