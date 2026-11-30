/**
 * Apps Script che riceve le risposte della web app VAD e le scrive nel Google Sheet.
 * Versione del codice: v12 (come v11 + foglio "anagrafica" con età e genere, pagina prima dei questionari). v11 (come v10 + foglio "feedback" con il commento facoltativo della schermata finale). Storia: v10 (90 storie in 6 gruppi, DUE scale (valenza e arousal) o TRE con la dominanza (versione "testi_dom"),
 * senza dominanza; voto modificabile finché non sono state date entrambe le risposte, con conteggio
 * e istanti dei cambi di voto; tempi per voto e ordine dei voti, tempo totale per storia,
 * questionari PANAS / STAI / BSI-18, tempo sulle pagine e tempo totale; lotti per storia, tempi_storie aggiornato una volta per lotto; colonne della dominanza in fondo a risposte e umore) – v10.
 *
 * Le risposte arrivano a "lotti": la web app invia una richiesta POST (JSON) subito dopo
 * ogni risposta, cioè dopo i due voti di ogni frase, dopo ogni stato d'animo e (quando la web app
 * li avrà) alla fine di ogni questionario. Ogni lotto diventa:
 *  - righe nel foglio "risposte": una riga per ogni frase valutata
 *    (valenza da −2 a +2, arousal da 1 a 5);
 *  - righe nel foglio "umore": una riga per ogni rilevazione dello stato d'animo
 *    (protocollo A: all'inizio, dopo la pausa che segue ogni storia, alla fine;
 *    valenza e arousal, come per le frasi);
 *  - righe nel foglio "questionari": una riga per ogni questionario compilato, con l'istante di
 *    inizio, l'istante di fine e la durata della compilazione;
 *  - i VOTI dei questionari in un foglio per questionario ("voti_PANAS", "voti_STAI-Y1",
 *    "voti_BSI-18", …): una riga per partecipante e una colonna per item ("item_1", "item_2", …),
 *    comodo per calcolare i punteggi. Le colonne degli item si creano da sole al primo invio;
 *  - righe nel foglio "tempi_pagine": tempo passato sulle pagine "di passaggio" (intro, spiegazione,
 *    prova, riscontro_prova) e, a fine sessione, la riga "totale_web_app" = tempo totale dall'apertura
 *    del sito all'ultima risposta, pause comprese (inizio, fine, durata_ms, tentativo, pagina_nascosta);
 *  - il foglio "tempi_storie" viene AGGIORNATO (non solo riempito): una riga per ogni storia di
 *    ogni partecipante, con la somma dei tempi di voto (vedi sotto).
 *
 * Per ogni frase e ogni stato d'animo arrivano anche le misure di risposta:
 *  - ts_valenza, ts_arousal: istante ESATTO (ora italiana, al millisecondo) del PRIMO tocco su
 *    ciascun omino (le due scale sono nella stessa pagina);
 *  - rt_valenza_ms, rt_arousal_ms: tempo di ciascun voto (il primo tocco). Le due scale sono
 *    sullo schermo insieme: il tempo di un voto va dal voto precedente (o dalla comparsa della
 *    schermata, per il primo) al tocco della figura; la somma dei due è il tempo della schermata;
 *  - n_cambi_valenza: quante volte la persona ha CAMBIATO il voto della valenza dopo il primo tocco
 *    (si può cambiare finché non sono state date entrambe le risposte; per l'arousal non si registra);
 *  - t_cambi_valenza_ms: momento di ogni cambio, in ms dalla comparsa della schermata (come rt_*_ms),
 *    separati da " ; " (il primo è il primo cambio, l'ultimo è l'n-esimo; vuota se non ci sono cambi).
 *    Il voto salvato nelle colonne valenza / arousal è sempre quello FINALE;
 *  - ordine_voti: ordine in cui sono state scelte le scale la prima volta (es. "V-A");
 *  - n_info: quante volte è stato aperto il pulsante (i);
 *  - pagina_nascosta: 1 se durante la risposta la persona è passata ad altra scheda o app.
 * La colonna "ricevuto" è il timestamp di arrivo nel foglio.
 *
 * TEMPO PER STORIA (foglio "tempi_storie"), calcolato qui, senza modifiche alla web app:
 *  - tempo_umore_prima_ms = rt_valenza_ms + rt_arousal_ms della domanda "come ti senti" mostrata
 *    PRIMA di quella storia (all'inizio per la storia 1, dopo la pausa per le altre);
 *  - tempo_frasi_ms = somma di rt_valenza_ms + rt_arousal_ms di tutte le frasi
 *    della storia;
 *  - tempo_storia_ms = tempo_umore_prima_ms + tempo_frasi_ms.
 * La riga si aggiorna a ogni frase che arriva: a storia finita contiene il totale.
 * Lo stato d'animo finale (dopo l'ultima storia) non appartiene a nessuna storia e non viene sommato.
 *
 * QUESTIONARI: formato atteso nel lotto (la web app li invierà quando saranno inseriti i testi):
 *   "questionari": [
 *     { "questionario": "PANAS",               // oppure "STAI-Y1", "STAI-Y2", "BSI-18", …
 *       "inizio": "2026-10-27T15:00:00.000Z",  // comparsa della prima domanda del questionario
 *       "fine":   "2026-10-27T15:03:12.500Z",  // conferma dell'ultima risposta
 *       "durata_ms": 192500,                   // facoltativa: se manca si calcola da fine − inizio
 *       "risposte": { "1": 3, "2": 5, … } }    // item → risposta (oppure [{ "item": "1", "risposta": 3 }, …])
 *   ]
 *
 * Il foglio "lotti" tiene l'elenco dei lotti già scritti: se lo stesso lotto arriva due
 * volte (per esempio perché la risposta di conferma si è persa e la pagina lo rimanda),
 * viene ignorato: le righe non si duplicano e i tempi per storia non si sommano due volte.
 *
 * Se un foglio esiste già ma con colonne diverse (versione precedente della web app),
 * NON viene sovrascritto: viene rinominato (es. "risposte_vecchio_2026-10-27_1539") e se ne crea
 * uno nuovo con l'intestazione giusta. Così i dati vecchi restano e quelli nuovi non si mescolano.
 *
 * Installazione: Estensioni → Apps Script nel Google Sheet, incolla questo file,
 * poi Distribuisci → Nuova distribuzione → App web (Esegui come: Me; Chi può accedere: Chiunque).
 * Dopo ogni modifica: Distribuisci → Gestisci distribuzioni → matita →
 * Versione: Nuova versione → Distribuisci (l'URL /exec resta lo stesso).
 */

const VERSIONE_CODICE = "v12";

// ID del Google Sheet "Risposte studio VAD" (la parte dell'indirizzo tra /d/ e /edit).
// Serve se lo script NON è stato creato da Estensioni → Apps Script dentro il foglio:
// in quel caso getActiveSpreadsheet() non trova niente e si apre il foglio con questo ID.
const ID_FOGLIO = "1U8CVtfzR4GjcmlcbJHwFXN7Y4bg2x3LxaGHLHW4wMUE";

// Misure di risposta (stessi nomi usati dalla web app): numeri, più l'ordine dei voti (testo)
const COLONNE_MISURE = ["rt_valenza_ms", "rt_arousal_ms", "n_info", "pagina_nascosta"];
const COLONNA_ORDINE = "ordine_voti";
// Momento ESATTO del (primo) tocco su ogni omino. La web app lo manda in UTC (es. 2026-11-03T14:35:07.412Z);
// qui viene convertito in ORA ITALIANA (es. 2026-11-03 15:35:07.412), come tutti gli altri orari del foglio.
const COLONNE_TS = ["ts_valenza", "ts_arousal"];
// Cambi di voto della SOLA valenza: quante volte è stato cambiato (numero) e il momento di ognuno
// in millisecondi dalla comparsa della schermata, come rt_*_ms (testo, separati da " ; ")
const COLONNE_CAMBI = ["n_cambi_valenza", "t_cambi_valenza_ms"];
// Dominanza (solo per la versione della web app con tre scale, "testi_dom"): colonne IN FONDO ai fogli
// "risposte" e "umore", vuote per la versione con due scale. Il voto, il tempo del primo tocco e l'istante del tocco.
const COLONNE_DOM = ["dominanza", "rt_dominanza_ms", "ts_dominanza"];

const NOME_FOGLIO = "risposte";
const INTESTAZIONE = [
  "ricevuto", "sessione", "inizio", "fine", "ordine_storia", "id_storia", "gruppo", "tipo_storia",
  "n_frase", "frase", "valenza", "arousal"
].concat(COLONNE_MISURE, [COLONNA_ORDINE], COLONNE_TS, COLONNE_CAMBI, ["user_agent", "versione", "immagine"], COLONNE_DOM);

// Registro dei lotti già scritti (serve a scartare gli invii doppi)
const NOME_FOGLIO_LOTTI = "lotti";
const INTESTAZIONE_LOTTI = ["ricevuto", "lotto", "sessione", "righe", "righe_umore"];

// Protocollo A: stato d'animo prima di ogni storia e alla fine (valenza, arousal)
const NOME_FOGLIO_UMORE = "umore";
const INTESTAZIONE_UMORE = [
  "ricevuto", "sessione", "momento", "ordine_storia", "id_storia_precedente",
  "id_storia_successiva", "pausa_s", "valenza", "arousal"
].concat(COLONNE_MISURE, [COLONNA_ORDINE], COLONNE_TS, COLONNE_CAMBI, ["user_agent", "versione"], COLONNE_DOM);

// Tempo totale per storia: una riga per (sessione, storia), aggiornata a ogni frase.
// "chiave" = sessione|ordine_storia, serve allo script per ritrovare la riga da aggiornare.
const NOME_FOGLIO_TEMPI = "tempi_storie";
const INTESTAZIONE_TEMPI = [
  "aggiornato", "sessione", "ordine_storia", "id_storia", "gruppo", "tipo_storia", "n_frasi_votate",
  "tempo_umore_prima_ms", "tempo_frasi_ms", "tempo_storia_ms", "chiave"
];
const COL_TEMPI = {};   // nome colonna → numero di colonna (1 = A)
INTESTAZIONE_TEMPI.forEach(function (c, i) { COL_TEMPI[c] = i + 1; });

// Questionari: una riga per questionario (tempi) e una riga per item (risposte)
const NOME_FOGLIO_QUEST = "questionari";
const INTESTAZIONE_QUEST = [
  "ricevuto", "sessione", "questionario", "inizio", "fine", "durata_ms", "n_item", "user_agent", "versione"
];
// Voti dei questionari: un foglio per questionario, "voti_" + nome (es. "voti_PANAS")
const PREFISSO_VOTI = "voti_";

// Tempo passato sulle pagine (e tempo totale sulla web app): una riga per pagina visitata
const NOME_FOGLIO_PAGINE = "tempi_pagine";
const INTESTAZIONE_PAGINE = [
  "ricevuto", "sessione", "pagina", "tentativo", "inizio", "fine", "durata_ms", "pagina_nascosta", "user_agent", "versione"
];

// Commento facoltativo lasciato dal partecipante nella schermata finale (anonimo): una riga per commento
const NOME_FOGLIO_FEEDBACK = "feedback";
const INTESTAZIONE_FEEDBACK = ["ricevuto", "sessione", "commento", "user_agent", "versione"];

// Dati anagrafici (pagina prima dei questionari): età, genere (maschio / femmina / altro) e, solo se la persona
// ha scelto "altro" e vuole, la specifica del genere (testo libero, facoltativo). Una riga per partecipante.
const NOME_FOGLIO_ANAGRAFICA = "anagrafica";
const INTESTAZIONE_ANAGRAFICA = ["ricevuto", "sessione", "eta", "genere", "genere_specifica", "user_agent", "versione"];
const GENERI_AMMESSI = ["maschio", "femmina", "altro"];

// Il Google Sheet: quello a cui è collegato lo script, altrimenti quello con ID_FOGLIO.
function ss_() {
  return SpreadsheetApp.getActiveSpreadsheet() || SpreadsheetApp.openById(ID_FOGLIO);
}

// Restituisce il foglio richiesto, creandolo con l'intestazione se non esiste.
// Se esiste ma ha un'intestazione diversa, lo rinomina e ne crea uno nuovo.
function foglio_(nome, intestazione) {
  const ss = ss_();
  let sh = ss.getSheetByName(nome);
  if (sh && sh.getLastRow() > 0) {
    const ncol = Math.max(sh.getLastColumn(), intestazione.length);
    const attuale = sh.getRange(1, 1, 1, ncol).getValues()[0].map(String);
    // intestazione vecchia ma più CORTA (stesse colonne, mancano solo quelle nuove in fondo, come le
    // colonne della dominanza): non si rinomina il foglio, si aggiungono le colonne mancanti
    const nAttuali = attuale.filter(function (c) { return c !== ""; }).length;
    const prefisso = nAttuali > 0 && nAttuali < intestazione.length &&
                     attuale.slice(0, nAttuali).every(function (c, i) { return c === intestazione[i]; }) &&
                     attuale.slice(nAttuali).every(function (c) { return c === ""; });
    if (prefisso) {
      // un foglio nuovo ha 26 colonne: se l'intestazione ne richiede di più (es. "risposte" con la dominanza: 27) si aggiungono
      if (intestazione.length > sh.getMaxColumns()) sh.insertColumnsAfter(sh.getMaxColumns(), intestazione.length - sh.getMaxColumns());
      sh.getRange(1, nAttuali + 1, 1, intestazione.length - nAttuali).setValues([intestazione.slice(nAttuali)]);
      return sh;
    }
    const uguale = intestazione.every(function (c, i) { return attuale[i] === c; }) &&
                   attuale.slice(intestazione.length).every(function (c) { return c === ""; });
    if (!uguale) {
      const data = Utilities.formatDate(new Date(), Session.getScriptTimeZone() || "Europe/Rome", "yyyy-MM-dd_HHmm");
      sh.setName(nome + "_vecchio_" + data);
      sh = null;
    }
  }
  if (!sh) sh = ss.insertSheet(nome);
  if (sh.getLastRow() === 0) {
    sh.appendRow(intestazione);
    sh.setFrozenRows(1);
  }
  return sh;
}

// Risposta JSON (la pagina legge il campo "ok" per sapere se il salvataggio è riuscito).
function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

// Accetta solo valori interi nell'intervallo [min, max]: protegge il foglio da dati sporchi.
function voto_(v, min, max) {
  const n = Number(v);
  if (v === "" || v === null || v === undefined || !Number.isInteger(n) || n < min || n > max) {
    throw new Error("voto non valido: " + v);
  }
  return n;
}
const valenza_ = function (v) { return voto_(v, -2, 2); };   // −2 … +2 (0 = neutro)
const scala5_ = function (v) { return voto_(v, 1, 5); };     // 1 … 5 (arousal, dominanza)
// dominanza: assente nella versione della web app con due scale (cella vuota), da 1 a 5 in quella con tre
const scala5Facoltativa_ = function (v) { return (v === undefined || v === null || v === "") ? "" : scala5_(v); };

// Numero (anche 0) oppure cella vuota: per le misure, dove 0 è un valore valido
// (es. pagina_nascosta = 0), a differenza di Number(x) || "" che trasformerebbe 0 in vuoto.
function numero_(v) {
  if (v === undefined || v === null || v === "") return "";
  const n = Number(v);
  return isFinite(n) ? n : "";
}
// come numero_, ma una cella vuota vale 0: serve per sommare i tempi
function zero_(v) { const n = numero_(v); return n === "" ? 0 : n; }
function misure_(r, colonne) {
  return (colonne || COLONNE_MISURE).map(function (k) { return numero_(r[k]); });
}
// i tre istanti dei tocchi (testo ISO, come "inizio" e "fine"); vuoti se la web app non li manda
function istanti_(r) {
  return COLONNE_TS.map(function (k) { return ora_(r && r[k]); });
}
// Dominanza: voto, tempo del primo tocco (ms) e istante del tocco in ora italiana; tre celle vuote se non c'è
function dom_(r) {
  return [scala5Facoltativa_(r && r.dominanza), numero_(r && r.rt_dominanza_ms), ora_(r && r.ts_dominanza)];
}
// Cambi di voto della valenza: numero di cambi (0 se nessuno) e momento di ognuno in ms dalla
// comparsa della schermata, separati da " ; " (es. "2519 ; 3400"). La web app manda già il testo pronto.
function cambi_(r) {
  let elenco = r && r.t_cambi_valenza_ms;
  if (!Array.isArray(elenco)) elenco = (elenco === undefined || elenco === null || elenco === "") ? [] : String(elenco).split(";");
  const tempi = elenco.map(function (x) { return numero_(String(x).trim()); }).filter(function (x) { return x !== ""; });
  const n = numero_(r && r.n_cambi_valenza);
  return [n === "" ? tempi.length : n, tempi.join(" ; ")];
}
// Istante ISO (UTC, come lo manda la web app) → ora italiana "2026-11-03 15:35:07.412" (gestisce da sola ora legale/solare).
// Se il testo non è una data valida resta com'è.
function ora_(iso) {
  if (iso === undefined || iso === null || iso === "") return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return testo_(iso, 40);
  return Utilities.formatDate(d, "Europe/Rome", "yyyy-MM-dd HH:mm:ss.SSS");
}

// ---------- formati delle celle ----------
// Google Sheets prova a indovinare il formato: un numero scritto sotto una colonna con le date
// (es. "ricevuto") veniva mostrato come data (0 → 30/12/1899, i millisecondi → anni assurdi) e, rileggendolo,
// lo script lo trovava come Date. Per questo il formato di ogni colonna è impostato SEMPRE in modo esplicito:
//  - ricevuto / aggiornato → data e ora con i secondi
//  - colonne numeriche → numero semplice (pausa_s con un decimale)
//  - tutte le altre → testo (le stringhe ISO e gli id non vengono più trasformati in date o numeri)
const FORMATO_DATAORA = "dd/MM/yyyy HH:mm:ss";
const RE_NUMERICHE = /^(ordine_storia|gruppo|tipo_storia|n_frase|valenza|arousal|dominanza|rt_.*_ms|n_cambi_.*|n_info|pagina_nascosta|durata_ms|tentativo|n_item|eta|n_frasi_votate|tempo_.*_ms|righe|righe_umore|item_.*)$/;
function formatoColonna_(nome) {
  if (nome === "ricevuto" || nome === "aggiornato") return FORMATO_DATAORA;
  if (nome === "pausa_s") return "0.0";
  if (RE_NUMERICHE.test(nome)) return "0";
  return "@";
}
// imposta i formati su nrighe righe a partire da "riga", secondo i nomi delle colonne (intestazione)
function formati_(sh, riga, nrighe, intestazione) {
  // Un foglio nuovo ha 1000 righe e 26 colonne: se servono di più si aggiungono da sole, così lo studio
  // non si blocca quando i partecipanti sono tanti (questa funzione viene chiamata prima di ogni scrittura).
  const ultima = riga + nrighe - 1;
  if (ultima > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), Math.max(ultima - sh.getMaxRows(), 1000));
  if (intestazione.length > sh.getMaxColumns()) sh.insertColumnsAfter(sh.getMaxColumns(), intestazione.length - sh.getMaxColumns());
  const f = intestazione.map(formatoColonna_);
  sh.getRange(riga, 1, nrighe, f.length).setNumberFormats(Array.from({ length: nrighe }, function () { return f; }));
}

// Testo "pulito": tronca i campi lunghi ed evita che una cella venga
// interpretata come formula (=, +, -, @ all'inizio).
function testo_(s, max) {
  let t = String(s == null ? "" : s).slice(0, max || 2000);
  if (/^[=+\-@]/.test(t)) t = "'" + t;
  return t;
}

// Scrive tutte le righe con una sola operazione: più veloce di tanti appendRow.
// "intestazione" è l'elenco delle colonne del foglio (foglio_ ha già controllato che coincida con quella
// scritta in riga 1: non serve rileggerla dal foglio a ogni invio).
function scrivi_(sh, righe, intestazione) {
  if (!righe.length) return;
  const riga = sh.getLastRow() + 1;
  formati_(sh, riga, righe.length, intestazione);    // prima i formati, poi i valori
  sh.getRange(riga, 1, righe.length, intestazione.length).setValues(righe);
}

// ---------- tempo per storia ----------
// Aggiunge tempi alla riga (sessione, ordine_storia) del foglio "tempi_storie", creandola se manca.
// agg = { id_storia, gruppo, tipo_storia, umore_ms, frasi_ms, n_frasi } (i campi assenti non cambiano)
function aggiornaTempoStoria_(sh, ora, sessione, ordine, agg) {
  const chiave = sessione + "|" + ordine;
  const trovata = sh.getRange(1, COL_TEMPI.chiave, Math.max(sh.getLastRow(), 1), 1)
                    .createTextFinder(chiave).matchEntireCell(true).findNext();
  let riga, valori;
  if (trovata) {
    riga = trovata.getRow();
    valori = sh.getRange(riga, 1, 1, INTESTAZIONE_TEMPI.length).getValues()[0];
  } else {
    riga = sh.getLastRow() + 1;
    valori = INTESTAZIONE_TEMPI.map(function () { return ""; });
    valori[COL_TEMPI.sessione - 1] = sessione;
    valori[COL_TEMPI.ordine_storia - 1] = ordine;
    valori[COL_TEMPI.chiave - 1] = chiave;
  }
  const v = function (c) { return zero_(valori[COL_TEMPI[c] - 1]); };
  const metti = function (c, x) { valori[COL_TEMPI[c] - 1] = x; };
  if (agg.id_storia) metti("id_storia", agg.id_storia);
  if (agg.gruppo !== undefined && agg.gruppo !== "") metti("gruppo", agg.gruppo);
  if (agg.tipo_storia !== undefined && agg.tipo_storia !== "") metti("tipo_storia", agg.tipo_storia);
  metti("n_frasi_votate", v("n_frasi_votate") + (agg.n_frasi || 0));
  metti("tempo_umore_prima_ms", v("tempo_umore_prima_ms") + (agg.umore_ms || 0));
  metti("tempo_frasi_ms", v("tempo_frasi_ms") + (agg.frasi_ms || 0));
  metti("tempo_storia_ms", v("tempo_umore_prima_ms") + v("tempo_frasi_ms"));
  metti("aggiornato", ora);
  formati_(sh, riga, 1, INTESTAZIONE_TEMPI);
  sh.getRange(riga, 1, 1, INTESTAZIONE_TEMPI.length).setValues([valori]);
}

// ---------- questionari ----------
// Trasforma le risposte di un questionario in una lista [{item, risposta}]:
// accetta sia un oggetto { "1": 3, "2": 5 } sia una lista [{ item: "1", risposta: 3 }].
function itemQuestionario_(r) {
  let lista = [];
  if (Array.isArray(r)) lista = r.map(function (x) { return { item: x && x.item, risposta: x && x.risposta }; });
  else if (r && typeof r === "object") lista = Object.keys(r).map(function (k) { return { item: k, risposta: r[k] }; });
  if (lista.length > 100) throw new Error("questionario con troppi item");
  return lista.map(function (x) {
    const n = numero_(x.risposta);
    return { item: testo_(x.item, 40), risposta: n !== "" ? n : testo_(x.risposta, 200) };
  });
}
// Foglio dei voti di un questionario: una riga per partecipante, una colonna per item.
// Le colonne "item_<n>" che mancano vengono aggiunte in fondo all'intestazione, così il foglio
// si adatta da solo al numero di item (20 per PANAS e STAI-Y1, 18 per BSI-18, …).
function scriviVoti_(ora, sessione, nome, item) {
  const ss = ss_();
  const nomeFoglio = PREFISSO_VOTI + nome.replace(/[^A-Za-z0-9_\-]/g, "_");
  let sh = ss.getSheetByName(nomeFoglio);
  if (!sh) { sh = ss.insertSheet(nomeFoglio); }
  if (sh.getLastRow() === 0) { sh.appendRow(["ricevuto", "sessione"]); sh.setFrozenRows(1); }
  let testa = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String);
  const nuove = item.map(function (x) { return "item_" + x.item; })
                    .filter(function (c, i, a) { return testa.indexOf(c) === -1 && a.indexOf(c) === i; });
  if (nuove.length) {
    testa = testa.concat(nuove);
    sh.getRange(1, 1, 1, testa.length).setValues([testa]);
  }
  const riga = testa.map(function () { return ""; });
  riga[testa.indexOf("ricevuto")] = ora;
  riga[testa.indexOf("sessione")] = sessione;
  item.forEach(function (x) { riga[testa.indexOf("item_" + x.item)] = x.risposta; });
  const r = sh.getLastRow() + 1;
  formati_(sh, r, 1, testa);
  sh.getRange(r, 1, 1, testa.length).setValues([riga]);
}

// Durata della compilazione: quella misurata dalla web app, altrimenti fine − inizio.
function durataQuestionario_(q) {
  const d = numero_(q.durata_ms);
  if (d !== "") return Math.round(d);
  const t0 = new Date(q.inizio).getTime(), t1 = new Date(q.fine).getTime();
  return (isFinite(t0) && isFinite(t1) && t1 >= t0) ? t1 - t0 : "";
}

function doPost(e) {
  // Il lock evita che due partecipanti che rispondono nello stesso istante
  // scrivano righe mescolate (e che la stessa riga dei tempi venga aggiornata da due invii insieme).
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    const d = JSON.parse(e.postData.contents);
    if (!d || typeof d !== "object") throw new Error("formato non valido");
    const risposte = Array.isArray(d.risposte) ? d.risposte : [];
    const umore = Array.isArray(d.umore) ? d.umore : [];
    const questionari = Array.isArray(d.questionari) ? d.questionari : [];
    const pagine = Array.isArray(d.pagine) ? d.pagine : [];
    if (risposte.length > 500) throw new Error("formato non valido");
    if (umore.length > 50) throw new Error("formato non valido (umore)");
    if (questionari.length > 10) throw new Error("formato non valido (questionari)");
    if (pagine.length > 20) throw new Error("formato non valido (pagine)");
    let anagrafica = null;
    if (d.anagrafica && typeof d.anagrafica === "object") {
      const eta = Number(d.anagrafica.eta), genere = String(d.anagrafica.genere || "").toLowerCase();
      if (!Number.isInteger(eta) || eta < 1 || eta > 120) throw new Error("età non valida");
      if (GENERI_AMMESSI.indexOf(genere) === -1) throw new Error("genere non valido");
      anagrafica = { eta: eta, genere: genere,
                     specifica: genere === "altro" ? testo_(String(d.anagrafica.genere_altro || "").trim(), 60) : "" };
    }
    const commento = testo_(typeof d.feedback === "string" ? d.feedback.trim() : "", 1500);
    if (risposte.length === 0 && umore.length === 0 && questionari.length === 0 && pagine.length === 0 && !commento && !anagrafica) throw new Error("lotto vuoto");

    // lotto già ricevuto? allora è un doppio invio: si conferma senza riscrivere
    const lotto = testo_(d.lotto, 100);
    const shLotti = foglio_(NOME_FOGLIO_LOTTI, INTESTAZIONE_LOTTI);
    if (lotto && shLotti.getRange("B:B").createTextFinder(lotto).matchEntireCell(true).findNext()) {
      return json_({ ok: true, duplicato: true, codice: VERSIONE_CODICE });
    }

    const ora = new Date();   // timestamp di arrivo ("ricevuto")
    const sessione = testo_(d.sessione, 64);
    // le righe vengono preparate e controllate tutte PRIMA di scrivere:
    // se un voto non è valido non si scrive niente, né nelle frasi né nell'umore né nei questionari
    const righe = risposte.map(function (r) {
      return [
        ora,
        sessione,
        ora_(d.inizio),
        ora_(d.fine),
        Number(r.ordine) || "",
        testo_(r.id_storia, 100),
        numero_(r.gruppo),
        numero_(r.tipo_storia),
        Number(r.n_frase) || "",
        testo_(r.frase, 2000),
        valenza_(r.valenza),
        scala5_(r.arousal)
      ].concat(misure_(r), [
        testo_(r[COLONNA_ORDINE], 20)
      ], istanti_(r), cambi_(r), [
        testo_(d.user_agent, 300),
        testo_(d.versione || "testi", 20),
        testo_(r.immagine, 200)
      ], dom_(r));
    });
    const righeUmore = umore.map(function (u) {
      return [
        ora,
        sessione,
        testo_(u.momento, 20),
        Number(u.ordine_storia) || "",
        testo_(u.id_storia_precedente, 100),
        testo_(u.id_storia_successiva, 100),
        Number(u.pausa_s) || 0,
        valenza_(u.valenza),
        scala5_(u.arousal)
      ].concat(misure_(u), [
        testo_(u[COLONNA_ORDINE], 20)
      ], istanti_(u), cambi_(u), [
        testo_(d.user_agent, 300),
        testo_(d.versione || "testi", 20)
      ], dom_(u));
    });
    const righeQuest = [], votiQuest = [];
    questionari.forEach(function (q) {
      const nome = testo_(q && q.questionario, 30);
      if (!nome) throw new Error("questionario senza nome");
      const item = itemQuestionario_(q.risposte);
      righeQuest.push([ora, sessione, nome, ora_(q.inizio), ora_(q.fine), durataQuestionario_(q),
                       item.length, testo_(d.user_agent, 300), testo_(d.versione || "testi", 20)]);
      votiQuest.push({ nome: nome, item: item });
    });

    // tempi delle pagine (durata: quella misurata dalla web app, altrimenti fine − inizio)
    const righePagine = pagine.map(function (p) {
      return [ora, sessione, testo_(p && p.pagina, 40), numero_(p && p.tentativo), ora_(p && p.inizio),
              ora_(p && p.fine), durataQuestionario_(p || {}), numero_(p && p.pagina_nascosta),
              testo_(d.user_agent, 300), testo_(d.versione || "testi", 20)];
    });

    if (righe.length) scrivi_(foglio_(NOME_FOGLIO, INTESTAZIONE), righe, INTESTAZIONE);
    if (righePagine.length) scrivi_(foglio_(NOME_FOGLIO_PAGINE, INTESTAZIONE_PAGINE), righePagine, INTESTAZIONE_PAGINE);
    if (anagrafica) {
      scrivi_(foglio_(NOME_FOGLIO_ANAGRAFICA, INTESTAZIONE_ANAGRAFICA),
              [[ora, sessione, anagrafica.eta, anagrafica.genere, anagrafica.specifica, testo_(d.user_agent, 300), testo_(d.versione || "testi", 20)]],
              INTESTAZIONE_ANAGRAFICA);
    }
    if (commento) {
      scrivi_(foglio_(NOME_FOGLIO_FEEDBACK, INTESTAZIONE_FEEDBACK),
              [[ora, sessione, commento, testo_(d.user_agent, 300), testo_(d.versione || "testi", 20)]], INTESTAZIONE_FEEDBACK);
    }
    if (righeUmore.length) scrivi_(foglio_(NOME_FOGLIO_UMORE, INTESTAZIONE_UMORE), righeUmore, INTESTAZIONE_UMORE);
    if (righeQuest.length) {
      scrivi_(foglio_(NOME_FOGLIO_QUEST, INTESTAZIONE_QUEST), righeQuest, INTESTAZIONE_QUEST);
      votiQuest.forEach(function (q) { scriviVoti_(ora, sessione, q.nome, q.item); });
    }

    // tempo per storia: stato d'animo PRIMA della storia + tutte le sue frasi.
    // I tempi si sommano in memoria per storia e il foglio si aggiorna UNA volta per storia
    // (prima era una ricerca e una scrittura per ogni frase: con una storia intera in un lotto era lentissimo).
    if (righe.length || righeUmore.length) {
      const perStoria = {};
      const agg = function (ordine) { return perStoria[ordine] || (perStoria[ordine] = { umore_ms: 0, frasi_ms: 0, n_frasi: 0 }); };
      umore.forEach(function (u) {
        const ordine = Number(u.ordine_storia);
        if (!ordine || u.momento === "fine") return;          // lo stato d'animo finale non è di nessuna storia
        const a = agg(ordine);
        a.id_storia = testo_(u.id_storia_successiva, 100);
        a.umore_ms += zero_(u.rt_valenza_ms) + zero_(u.rt_arousal_ms) + zero_(u.rt_dominanza_ms);
      });
      risposte.forEach(function (r) {
        const ordine = Number(r.ordine);
        if (!ordine) return;
        const a = agg(ordine);
        a.id_storia = testo_(r.id_storia, 100); a.gruppo = numero_(r.gruppo); a.tipo_storia = numero_(r.tipo_storia);
        a.n_frasi += 1;
        a.frasi_ms += zero_(r.rt_valenza_ms) + zero_(r.rt_arousal_ms) + zero_(r.rt_dominanza_ms);
      });
      const ordini = Object.keys(perStoria);
      if (ordini.length) {
        const shTempi = foglio_(NOME_FOGLIO_TEMPI, INTESTAZIONE_TEMPI);
        ordini.forEach(function (o) { aggiornaTempoStoria_(shTempi, ora, sessione, Number(o), perStoria[o]); });
      }
    }

    if (lotto) {
      const rl = shLotti.getLastRow() + 1;
      formati_(shLotti, rl, 1, INTESTAZIONE_LOTTI);
      shLotti.getRange(rl, 1, 1, INTESTAZIONE_LOTTI.length).setValues([[ora, lotto, sessione, righe.length, righeUmore.length]]);
    }
    return json_({ ok: true, righe: righe.length, righe_umore: righeUmore.length,
                   questionari: righeQuest.length, pagine: righePagine.length, codice: VERSIONE_CODICE });
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err), codice: VERSIONE_CODICE });
  } finally {
    lock.releaseLock();
  }
}

// Aprendo l'URL /exec nel browser si vede questo messaggio: utile per controllare
// che la distribuzione funzioni, quale versione del codice gira e su quale foglio scrive.
function doGet() {
  let foglio = "", righe = {};
  try {
    const ss = ss_();
    foglio = ss.getName();
    const voti = ss.getSheets().map(function (sh) { return sh.getName(); })
                   .filter(function (n) { return n.indexOf(PREFISSO_VOTI) === 0; });
    [NOME_FOGLIO, NOME_FOGLIO_ANAGRAFICA, NOME_FOGLIO_UMORE, NOME_FOGLIO_TEMPI, NOME_FOGLIO_PAGINE, NOME_FOGLIO_QUEST, NOME_FOGLIO_FEEDBACK].concat(voti, [NOME_FOGLIO_LOTTI])
      .forEach(function (n) {
        const sh = ss.getSheetByName(n);
        righe[n] = sh ? Math.max(sh.getLastRow() - 1, 0) : "non ancora creato";
      });
  } catch (err) {
    foglio = "ERRORE: " + (err && err.message || err);
  }
  return json_({
    ok: true,
    messaggio: "Web app VAD attiva (codice " + VERSIONE_CODICE + ": 90 storie, valenza da -2 a +2 e arousal, due scale insieme, " +
               "cambi di voto, tempi per storia, questionari, tempi delle pagine, commenti). Le risposte arrivano via POST.",
    foglio: foglio,
    righe: righe
  });
}
