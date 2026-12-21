# Regole di ribilanciamento e di pausa, con esempi di calcolo

Valori di riferimento del cliente pilota: CPA obiettivo 9 €, `risultati_minimi` 3, `variazione_budget_max_percentuale` 20, `cpa_fuori_soglia_percentuale` 40. Le opzioni del cliente valgono sempre sui valori di qui.

## Soglie

| Regola | Valore | Fonte |
|---|---|---|
| Volume minimo per giudicare | `risultati ≥ risultati_minimi` oppure `spesa ≥ 2 × CPA obiettivo` | opzioni |
| Togliere budget | CPA > obiettivo × 1,2 | regola di HQ Lab |
| Dare budget | CPA < obiettivo × 0,9 | regola di HQ Lab |
| Variazione per oggetto | entro `variazione_budget_max_percentuale` (default 20%) | opzioni; oltre circa il 20% il gruppo può ripartire in apprendimento (regola nota, da verificare con una fonte ufficiale) |
| Variazione netta giornaliera | ≤ 0, salvo richiesta esplicita del Capo | regola di HQ Lab |
| Proiezione di fine mese | ≤ tetto mensile del cliente | scheda cliente |
| Budget minimo | 1 € al giorno | regola di HQ Lab |
| Oggetti esclusi | in apprendimento, modificati nelle ultime 72 ore | `ads_get_ad_entities`, `ads_account_get_activity_logs` |
| Livello | CBO → campagna, ABO → gruppo, mai entrambi | struttura della campagna |
| Ordine | prima le riduzioni, poi gli aumenti | regola di HQ Lab |
| Pausa di un annuncio | CPA > obiettivo × (1 + `cpa_fuori_soglia_percentuale` / 100) da almeno 3 giorni, con volumi sufficienti, almeno un annuncio attivo rimasto nel gruppo | opzioni |

## Esempio 1 · Ribilanciamento a saldo zero

Settimana 14–20/12, CPA obiettivo 9 €, variazione massima 20%.

| Gruppo | Spesa | Risultati | CPA | Esito |
|---|---|---|---|---|
| [HQ] 25–45 · 5 km | 140,00 € | 23 | 140,00 / 23 = 6,09 € | 6,09 < 9 × 0,9 = 8,10: riceve budget |
| [HQ] 45–60 · 5 km | 140,00 € | 9 | 140,00 / 9 = 15,56 € | 15,56 > 9 × 1,2 = 10,80: cede budget |
| [HQ] Retargeting | 21,00 € | 2 | non giudicato | in apprendimento e 2 < 3 |

Modifiche, prima la riduzione:
1. 45–60: da 20,00 € a 16,00 €; (16 − 20) / 20 × 100 = −20,0% (entro 20%).
2. 25–45: da 20,00 € a 24,00 €; (24 − 20) / 20 × 100 = +20,0% (entro 20%).

Variazione netta: (16 − 20) + (24 − 20) = −4 + 4 = 0 €.

Proiezione: speso al 20/12 760,00 €; budget dopo 16 + 24 + 3 = 43 € al giorno; giorni rimanenti dal 21 al 31 dicembre = 11; 760,00 + 43 × 11 = 760,00 + 473,00 = 1.233,00 € ≤ tetto 1.300,00 €.

## Esempio 2 · Variazione oltre la soglia

Il gruppo 25–45 rende bene e si vorrebbe passare da 20 € a 30 €: (30 − 20) / 20 × 100 = +50%. Supera il 20%: il massimo è 20 × 1,2 = 24,00 €. Si propone 24,00 € e si scrive il motivo.

## Esempio 3 · Variazione netta positiva

Riduzione 45–60 di 2 € e aumento 25–45 di 4 €: −2 + 4 = +2 € al giorno. Senza una richiesta del Capo scritta nella run, non si propone: si riduce l'aumento a 2 € (da 20,00 € a 22,00 €, +10,0%).

## Esempio 4 · Pausa di un annuncio

Soglia: 9 × (1 + 40 / 100) = 9 × 1,4 = 12,60 €.
Annuncio «V2 · Video 15s» del gruppo 45–60, 14–20/12: spesa 90,00 €, risultati 5, CPA 90,00 / 5 = 18,00 € > 12,60 €, sopra soglia in 7 giorni su 7; 5 ≥ 3 risultati: volumi sufficienti. Nel gruppo resta attivo «V1 · Carosello orari»: la pausa si può proporre. Una bozza `pausa-annunci` per questo annuncio.

## Esempio 5 · Dati insufficienti

Gruppo «[HQ] Interessi pilates»: spesa 15,00 €, 1 risultato. 1 < 3 e 15,00 < 2 × 9,00 = 18,00: dati insufficienti, nessuna modifica.
