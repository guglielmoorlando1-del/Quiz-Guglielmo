# Quiz by Ebriel

Quiz a risposta multipla da giocare in compagnia: ognuno risponde dal proprio telefono.

- **Crea partita**: chi organizza apre la sala e condivide codice, link o QR.
- **Entra in una partita**: gli altri inseriscono il codice, senza account e senza installare nulla.
- **Schermo TV**: aprendo la partita su TV o PC le domande si vedono in grande e i telefoni diventano pulsantiere A-B-C-D.
- **Squadre**, **allenamento da soli** e **classifiche dei gruppi** salvate sul dispositivo che crea le partite.
- Punteggio: 500 punti per la risposta esatta più fino a 500 di bonus velocità.

Le domande sono in `domande.js`: per aggiungerne basta una riga nel formato
`['categoria', 'Domanda?', 'Risposta giusta', 'Sbagliata', 'Sbagliata', 'Sbagliata']`.

Il collegamento tra i telefoni usa WebRTC tramite [PeerJS](https://peerjs.com).
