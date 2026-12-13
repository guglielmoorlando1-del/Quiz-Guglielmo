# Nomi Cose Città by Ebriel

Il classico "nomi, cose, città" da giocare in compagnia: ognuno scrive dal proprio telefono, la TV (o un PC) fa da tabellone.

## Come si gioca
1. Chi organizza apre il sito e tocca **Crea partita**: sceglie se giocare anche lui dal telefono o se il dispositivo fa solo da schermo (TV/PC), le categorie (da 3 a 10, anche inventate), quanti turni e il tempo massimo.
2. Gli altri aprono il sito sul telefono, toccano **Entra in una partita** e scrivono il codice di 4 caratteri (o inquadrano il QR).
3. A ogni turno esce una lettera: si scrive una parola per ogni categoria. Chi completa tutto può premere **STOP**: agli altri restano 10 secondi.
4. Poi tutti vedono tutte le risposte. Il gioco controlla da solo ogni parola: la cerca nell'elenco della categoria (comuni italiani e città del mondo, nomi, cognomi, nazioni, animali, frutta e verdura, mestieri, marche, cantanti, film...) o nel dizionario per le categorie libere (Cose, Aggettivi, Verbi, categorie inventate). Le parole trovate valgono, ma gli altri possono bocciarle con ✗; quelle non trovate valgono solo se più della metà degli altri le salva con ✓; quelle senza senso ("Iiii", "Krtz") non valgono mai. Giocando da soli contano solo le parole trovate.
5. Punti: **10** per una parola valida, **5** se l'ha scritta anche qualcun altro, **20** se sei l'unico ad aver scritto una parola valida in quella categoria.

## Fonti di dizionario ed elenchi
- Parole italiane, nomi e cognomi: [paroleitaliane](https://github.com/napolux/paroleitaliane) di Francesco Napoletano (licenza MIT).
- Comuni italiani: dati ISTAT (CC BY 3.0 IT), tramite [comuni-json](https://github.com/matteocontrini/comuni-json).
- Nazioni: nomi italiani di [iso-codes](https://salsa.debian.org/iso-codes-team/iso-codes) tramite pycountry.
- Gli altri elenchi (animali, frutta e verdura, mestieri, marche, cantanti, film...) sono stati scritti a mano per il gioco.

## Dettagli tecnici
- Pagina statica (HTML, CSS, JavaScript), nessun server: i telefoni si collegano direttamente al dispositivo di chi organizza (WebRTC tramite PeerJS).
- Le risposte restano nascoste agli altri finché il turno non si chiude; mentre si scrive vengono salvate sul telefono e mandate in bozza, così non si perdono se il telefono si scollega o la pagina si ricarica.
- Se chi organizza esce dalla pagina la partita va in pausa e riprende al suo ritorno; se ricarica, la partita si ripristina con lo stesso codice e gli stessi punti.
- Chat in sala d'attesa e durante la partita.
