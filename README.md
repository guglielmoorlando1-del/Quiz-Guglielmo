# Quiz by Ebriel

Quiz a risposta multipla da giocare in compagnia: ognuno risponde dal proprio telefono.

## Come si gioca

- **Crea partita**: chi organizza apre la sala e condivide codice, link o QR.
- **Entra in una partita**: gli altri inseriscono il codice, senza account e senza installare nulla.
- **Schermo TV**: aprendo la partita su TV o PC le domande si vedono in grande e i telefoni diventano pulsantiere A-B-C-D.
- **Squadre**, **allenamento da soli** e **classifiche dei gruppi**, salvate sul dispositivo che crea le partite
  (con "Salva copia" / "Carica copia" si spostano su un altro telefono).
- **Punteggio**: 500 punti per la risposta esatta più fino a 500 di bonus velocità, misurata sul telefono di chi
  risponde (senza le pause e senza i ritardi di rete).
- **Niente domande ripetute**: il dispositivo che crea le partite ricorda le domande già uscite (in tutti i gruppi e
  nell'allenamento) e propone sempre prima quelle mai viste, poi quelle uscite da più tempo.

## Imprevisti gestiti

- **Chi organizza esce dalla pagina** (cambia app, blocca il telefono): la partita va in pausa per tutti e riprende al
  suo ritorno. Se ricarica o chiude la scheda, riaprendo il sito ritrova la partita con lo stesso codice e gli stessi
  punteggi, e i giocatori rientrano da soli.
- **Cade la rete di chi organizza** (tutti i giocatori spariscono insieme): invece di far scorrere le domande a vuoto la
  partita va in pausa e riprende appena rientrano; dopo un minuto senza nessuno, o con "Riprendi ora", si continua.
- **Cade la rete di un giocatore** o il telefono si blocca: il telefono si ricollega da solo e ritrova la domanda in
  corso. Una risposta data in tempo vale anche se arriva in ritardo: viaggia insieme alla richiesta di rientro e, se i
  risultati sono già usciti, li aggiorna per tutti.

## Domande

Le circa 1.450 domande sono in `domande.js` (facili) e `domande_difficili.js`: per aggiungerne basta una riga nel formato
`['categoria', 'Domanda?', 'Risposta giusta', 'Sbagliata', 'Sbagliata', 'Sbagliata']`.
Le quattro risposte vanno scritte con la stessa forma e lunghezza simile, così che quella giusta non si riconosca
dall'aspetto.

## Leggerezza

La pagina scarica subito solo `app.js` e la libreria di collegamento: le domande arrivano quando servono (home, nuova
partita, allenamento), il generatore di QR solo quando si apre una sala, e `domande_storico.js` solo una volta, per
convertire la memoria delle domande salvata dalle versioni precedenti. Chi entra in una partita da link scarica meno
della metà dei dati. `sw.js` serve solo a disattivare la vecchia cache offline sui telefoni che l'avevano.

Il collegamento tra i telefoni usa WebRTC tramite [PeerJS](https://peerjs.com) (versione 1.5.5, l'ultima disponibile).
