# Nomi Cose Città by Ebriel

Il classico "nomi, cose, città" da giocare in compagnia: ognuno scrive dal proprio telefono, la TV (o un PC) fa da tabellone.

## Come si gioca
1. Chi organizza apre il sito e tocca **Crea partita**: sceglie se giocare anche lui dal telefono o se il dispositivo fa solo da schermo (TV/PC), le categorie (da 3 a 10, anche inventate), quanti turni e il tempo massimo.
2. Gli altri aprono il sito sul telefono, toccano **Entra in una partita** e scrivono il codice di 4 caratteri (o inquadrano il QR).
3. A ogni turno esce una lettera: si scrive una parola per ogni categoria. Chi completa tutto può premere **STOP**: agli altri restano 10 secondi.
4. Poi tutti vedono tutte le risposte e bocciano quelle sbagliate: una parola non vale se la boccia più della metà degli altri giocatori.
5. Punti: **10** per una parola valida, **5** se l'ha scritta anche qualcun altro, **20** se sei l'unico ad aver scritto una parola valida in quella categoria.

## Dettagli tecnici
- Pagina statica (HTML, CSS, JavaScript), nessun server: i telefoni si collegano direttamente al dispositivo di chi organizza (WebRTC tramite PeerJS).
- Le risposte restano nascoste agli altri finché il turno non si chiude; mentre si scrive vengono salvate sul telefono e mandate in bozza, così non si perdono se il telefono si scollega o la pagina si ricarica.
- Se chi organizza esce dalla pagina la partita va in pausa e riprende al suo ritorno; se ricarica, la partita si ripristina con lo stesso codice e gli stessi punti.
- Chat in sala d'attesa e durante la partita.
