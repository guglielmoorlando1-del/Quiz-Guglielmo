# Fatt Mastro

*Nisciuno nasce ’mparato.* Il mestiere, da chi lo sa fare a chi comincia.

App per i mestieri edili: un artigiano esperto racconta un lavoro, un tecnico lo controlla, chi comincia lo impara nella
sua lingua. È un prototipo.

## Come funziona

1. **Il mastro racconta** un lavoro un passo alla volta, scrivendo o dettando. Per ogni passo l'app chiede da cosa si
   capisce che va bene e dove si sbaglia.
2. **Il tecnico controlla** la scheda. Finché non la approva resta l'avviso di non usarla in cantiere, in tutte le lingue.
3. **Chi impara** la legge o la ascolta, poi risponde alle domande ricavate dalla scheda.
4. Si parte da *guaglione*, con la prova superata si diventa *mezza cucchiara*. Quando un mastro vede il lavoro finito e lo
   conferma, si è *fatt mastro* di quel lavoro.

Se la scheda viene corretta, approvazione, traduzioni e prove vanno rifatte.

Non è un attestato e non sostituisce la formazione obbligatoria né le schede tecniche dei prodotti.

## Dati

- Schede, foto, video e nomi restano nel browser (IndexedDB). Non c'è un server e non ci sono account.
- Link e QR contengono il testo della scheda dopo il `#`: chi li riceve può leggerla. Foto e video non sono compresi.
- "Salva una copia" crea un file con schede, prove e foto, da caricare su un altro telefono.
- "Approvata" e "Confermato da" sono dichiarazioni di chi usa l'app: non c'è una firma digitale.

## Lingue

Italiano, rumeno, arabo, albanese, inglese, francese, ucraino e spagnolo. I pulsanti sono già tradotti in `lingue.js`; i
testi delle schede si traducono con il browser, dove possibile, o copiando la richiesta in un'AI. Le traduzioni vanno
rilette da chi parla la lingua.

## File

| File | Contenuto |
| --- | --- |
| `app.js` | schermate e azioni |
| `scheda.js` | regole delle schede, domande, link, traduzioni |
| `archivio.js` | salvataggio sul telefono |
| `lingue.js`, `esempio.js` | testi e scheda di esempio |
| `sw.js` | uso senza rete |

Nessuna compilazione: `python3 -m http.server` nella cartella principale, poi `/fattmastro/`. Prove:
`node --test tests/fattmastro.mjs`. Se si aggiunge un file, va inserito anche nell'elenco di `sw.js`.

Il quiz nella cartella principale cancella le cache delle app sullo stesso indirizzo: se lo si apre, Fatt Mastro torna
disponibile senza rete alla prima apertura successiva con la rete. Le schede salvate non vengono toccate.

Carattere Barlow, licenza SIL OFL (`font/LICENZA-OFL.txt`). QR: qrcode-generator, licenza MIT.
