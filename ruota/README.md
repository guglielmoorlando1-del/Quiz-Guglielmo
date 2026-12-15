# La Ruota di Rino

Il gioco della ruota da fare in compagnia, nel browser: niente da installare.

- **Sulla TV o sul PC** si apre la partita: lì si vedono il tabellone e la ruota.
- **Sui telefoni** ognuno entra con il codice di 4 caratteri (o inquadrando il QR) e gioca dal proprio schermo: gira la ruota, chiama le consonanti, compra le vocali, scrive la soluzione.
- **Quanti giocatori si vuole**: da 1 a 12.
- **Manche classiche** (da 2 a 6) con Bancarotta, Passa e Jolly; **Rapida** facoltativa (le lettere si scoprono da sole, vince chi prenota per primo); **Triplete** facoltativo (tre frasi sullo stesso tema, 1.000 € a frase, 5.000 € a chi le prende tutte); **spicchi speciali** facoltativi (Raddoppio e Sorpresa).
- **Chat** in sala d'attesa e durante la partita: messaggi ed emoji dal telefono, fumetti sulla TV.
- Si può anche giocare senza TV: chi crea la partita sceglie *Gioco anch'io da qui*.

## Regole in breve
- Al tuo turno: **Gira la ruota** → scegli una consonante e vinci il valore uscito per ogni volta che compare.
- **Compra vocale**: costa 500 dal montepremi della manche.
- **Risolvi**: scrivi la frase (accenti, apostrofi e maiuscole non contano; nelle frasi lunghe un errore di battitura è perdonato).
- Lettera assente, *Passa*, soluzione sbagliata o tempo scaduto: il turno passa. *Bancarotta* azzera tutto: il montepremi della manche e anche il totale vinto nelle manche precedenti. Il **Jolly** salva il turno una volta.
- Chi indovina incassa il montepremi della manche (almeno 1.000); gli altri lo perdono.
- Nell'ultima manche (con almeno 3 manche classiche) i valori della ruota sono doppi.
- Quando restano solo vocali si possono comprare anche senza 500 in cassa.

## Collegamento
Il dispositivo che crea la partita fa da centrale: i telefoni si collegano direttamente a lui (WebRTC con PeerJS). Il servizio pubblico di PeerJS serve solo a "presentare" i dispositivi. Se chi organizza esce dalla pagina la partita va in pausa; se la ricarica, riparte con gli stessi montepremi. Chi perde la rete rientra da solo.

## Frasi
Le frasi sono in `frasi.js` nel formato `["Categoria", "FRASE IN MAIUSCOLO"]`; i Triplete in `TRIPLETE` come `["Tema", [tre frasi]]`. Ogni parola deve stare in una riga del tabellone (al massimo 14 caselle, 12 nella prima e nell'ultima riga). Le frasi difficili (più lunghe, con parole rare) sono in `frasi_difficili.js` nello stesso formato: all'apertura della sala si sceglie tra frasi normali, difficili o miste (normali nella prima metà, difficili nella seconda). Il dispositivo che crea le partite ricorda le frasi già uscite e propone prima quelle nuove.
