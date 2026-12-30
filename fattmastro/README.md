# Fatt Mastro

*Nisciuno nasce ’mparato.* Il mastro parla, l'apprendista inquadra.

Questa è la parte per chi impara: si inquadra il QR di un cartello in cantiere e si apre una lezione, un passo alla volta,
in italiano, rumeno o arabo. Non servono account né installazione. È un prototipo.

## Come funziona

1. Un artigiano racconta un lavoro. Con uno strumento a parte il racconto diventa una scheda.
2. Un tecnico la approva. Solo allora si stampano i cartelli, uno per lingua.
3. Chi impara inquadra il QR, guarda, legge o ascolta un passo alla volta e risponde alle domande ricavate dalla scheda.
   Se accende l'ascolto, prosegue da solo a ogni passo; si va avanti anche scorrendo col dito.
4. Si parte da *guaglione*; con la prova superata si è *mezza cucchiara*; quando un mastro vede il lavoro finito e lo
   conferma sul telefono di chi impara, si è *fatt mastro* di quel lavoro.

Non è un attestato e non sostituisce la formazione obbligatoria né le schede tecniche dei prodotti.

## QR e versioni

- La scheda è scritta dentro il QR, dopo il `#`: non passa da nessun archivio e, dopo la prima apertura, funziona senza rete.
- Più cartelli dello stesso lavoro in lingue diverse si uniscono in una sola scheda.
- Una scheda corretta cambia versione. Chi inquadra un cartello vecchio e ha già la versione nuova vede quella nuova; chi
  non l'ha vede quella vecchia, quindi i cartelli superati vanno tolti.

## Dati

Schede e nomi restano nel browser del telefono (IndexedDB). "Approvata da" e "Confermato da" sono dichiarazioni, non firme:
chi costruisce un link a mano può scriverci qualsiasi nome.

## File

| File | Contenuto |
| --- | --- |
| `app.js` | schermate |
| `scheda.js` | regole, domande, formato dei QR |
| `lingue.js`, `esempio.js` | testi e scheda di esempio |
| `icone.js` | pittogrammi dei gesti; il nome del disegno viaggia nel QR con il passo |
| `archivio.js`, `sw.js` | salvataggio sul telefono e uso senza rete |

Prove: `node --test tests/fattmastro.mjs`. Se si aggiunge un file, va inserito anche in `sw.js`; a ogni modifica si
aumenta il numero in `NOME`. `scheda.js`, `lingue.js` e `icone.js` sono copiati nello strumento che crea le schede: vanno tenuti uguali.

Il quiz nella cartella principale cancella le cache delle app sullo stesso indirizzo. Dopo averlo aperto, Fatt Mastro torna
disponibile senza rete alla prima apertura con la rete. Le schede salvate restano.

Carattere Barlow, licenza SIL OFL (`font/LICENZA-OFL.txt`).
