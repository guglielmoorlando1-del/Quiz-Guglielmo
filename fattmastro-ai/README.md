# Servizio AI di Fatt Mastro

Funzione Netlify che collega l'app a Claude (Haiku 5.5) tramite Netlify AI Gateway, senza chiavi nel codice.

- Risponde solo all'indirizzo dell'app e a chi ha il codice (`CODICE_AI`).
- Fa solo cinque cose: divide un racconto in passi, prepara le domande, rifinisce la scheda, traduce, risponde a chi impara.
- Si ferma da sola quando la spesa stimata del mese arriva a `LIMITE_CREDITI` (30 se non indicato) e accetta al massimo 20 richieste al minuto per indirizzo.
- Non salva i testi: conserva solo il totale speso nel mese.

Attenzione: i crediti Netlify sono in comune con gli altri siti dello stesso team. Se finiscono, si fermano tutti.
