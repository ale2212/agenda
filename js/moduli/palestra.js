// =============================================================================
// MODULO PALESTRA
// Collezioni:
//   "palestra.schede"   → { nome, dataInizio, note, esercizi: [{ id, giorno, nome, serie, ripetizioni, recupero, note }] }
//   "palestra.registro" → { data, esercizio, carico, ripetizioni, note }
//   "palestra.misure"   → { data, valori: { peso: 72.4, massa_grassa: 16.1, ... } }
//
// Il registro salva il NOME dell'esercizio: i progressi su "Panca piana"
// continuano anche quando passi a una scheda nuova.
// =============================================================================

import { h, numero, oggi, dataBreve, giorniFa, leggiNumero, avviso, segmenti, campo,
         inputNumero, vuoto, conferma, graficoLinea, graficoLinee, formModifica,
         nuovoId, spostaNelGruppo, intestazioneModificabile, bottoniSposta } from "../ui.js";
import * as timer from "../timer.js";

const RECUPERO_PREDEFINITO = 90; // secondi, se nella scheda il recupero non è indicato

const SCHEDE = "palestra.schede";
const REGISTRO = "palestra.registro";
const MISURE_DB = "palestra.misure";

// Per aggiungere una misura (es. braccio) basta una riga qui.
// meglio: "su" = aumento in verde, "giu" = diminuzione in verde, null = neutro
// Il peso della bilancia di casa è salvato a parte ("peso_casa"), così resta distinto da quello del nutrizionista
const PESO_CASA = "peso_casa";
const MISURE = [
  { chiave: "peso", nome: "Peso", unita: "kg", meglio: null },
  { chiave: "massa_muscolare", nome: "Massa muscolare", unita: "kg", meglio: "su" },
  { chiave: "massa_grassa", nome: "Massa grassa", unita: "%", meglio: "giu" },
  { chiave: "vita", nome: "Vita", unita: "cm", meglio: "giu" },
];

// ---------------------------------------------------------------- stato pagina
let schedaScelta = null;
let esercizioScelto = null;
let bozzaMisure = { data: oggi(), valori: {} };
let bozzaPesata = { data: oggi(), peso: "" };
let bozzaEsercizio = { giorno: "", nome: "", serie: "3", ripetizioni: "8-10", recupero: "", note: "" };

const chiave = (nome) => nome.trim().toLowerCase();

// ---------------------------------------------------------------- lettura dati
async function leggiSchede(db) {
  const s = await db.tutti(SCHEDE);
  return s.sort((a, b) => b.dataInizio.localeCompare(a.dataInizio) || b.id - a.id);
}
async function leggiRegistro(db) {
  const r = await db.tutti(REGISTRO);
  return r.sort((a, b) => b.data.localeCompare(a.data) || b.id - a.id);
}
async function leggiMisure(db) {
  const m = await db.tutti(MISURE_DB);
  return m.sort((a, b) => a.data.localeCompare(b.data));
}

function giorniDi(scheda) {
  return [...new Set(scheda.esercizi.map((e) => e.giorno))];
}

/** Ultima registrazione per ogni esercizio: { "panca piana": {...} } */
function ultimePerEsercizio(registro, primaDi = null) {
  const mappa = {};
  for (const r of registro) {
    if (primaDi && r.data >= primaDi) continue;
    if (!mappa[chiave(r.esercizio)]) mappa[chiave(r.esercizio)] = r;
  }
  return mappa;
}

/** Carico massimo per ogni data, in ordine cronologico. */
function andamentoEsercizio(registro, nome) {
  const perData = {};
  for (const r of registro.filter((r) => chiave(r.esercizio) === chiave(nome))) {
    perData[r.data] = Math.max(perData[r.data] ?? -Infinity, r.carico);
  }
  return Object.entries(perData).sort(([a], [b]) => a.localeCompare(b)).map(([x, y]) => ({ x, y }));
}

const kg = (n) => `${numero(n)} kg`;
const obiettivo = (e) =>
  [`${e.serie} × ${e.ripetizioni}`, e.recupero ? `recupero ${e.recupero}` : null].filter(Boolean).join(", ");

function variazione(delta, unita, meglio) {
  if (!delta) return h("span", { class: "variazione" }, `invariato`);
  const buona = meglio === "su" ? delta > 0 : meglio === "giu" ? delta < 0 : null;
  const classe = buona === null ? "variazione" : buona ? "variazione buona" : "variazione cattiva";
  return h("span", { class: classe }, `${delta > 0 ? "+" : "−"}${numero(Math.abs(delta))} ${unita}`);
}

// ================================================================ CARICHI
// Vista semplice: le schede con l'ultimo carico di ogni esercizio, in qualunque ordine li fai.
// Quando alzi il carico tocchi "Aggiorna": il nuovo valore vale da oggi (e finisce nei Progressi).
let inAggiornamento = null;   // id dell'esercizio con il modulo di aggiornamento aperto
let giornoVisto = "tutti";

async function carichi(el, ctx) {
  const schede = await leggiSchede(ctx.db);
  if (!schede.length) {
    el.append(vuoto("Prima inserisci la scheda del tuo trainer.",
      h("a", { class: "bottone", href: "#/palestra/schede" }, "Crea la scheda")));
    return;
  }
  const scheda = schede.find((s) => s.id === schedaScelta) || schede[0];
  const giorni = giorniDi(scheda);
  if (!giorni.length) {
    el.append(vuoto(`"${scheda.nome}" non ha ancora esercizi.`,
      h("a", { class: "bottone", href: "#/palestra/schede" }, "Aggiungi esercizi")));
    return;
  }
  const registro = await leggiRegistro(ctx.db);   // dal più recente
  const storicoDi = (nome) => registro.filter((r) => chiave(r.esercizio) === chiave(nome));

  if (schede.length > 1) {
    el.append(campo("Scheda", h("select", {
      onchange: (e) => { schedaScelta = Number(e.target.value); inAggiornamento = null; ctx.ricarica(); },
    }, schede.map((s) => h("option", { value: s.id, selected: s.id === scheda.id }, s.nome)))));
  }
  if (giorni.length > 1) {
    if (giornoVisto !== "tutti" && !giorni.includes(giornoVisto)) giornoVisto = "tutti";
    el.append(segmenti([{ valore: "tutti", etichetta: "Tutti" }, ...giorni.map((g) => ({ valore: g, etichetta: g }))],
      giornoVisto, (g) => { giornoVisto = g; ctx.ricarica(); }, { nome: "giorno" }));
  }

  for (const g of giorni.filter((x) => giornoVisto === "tutti" || x === giornoVisto)) {
    if (giorni.length > 1) el.append(h("h3", { class: "titolo-giorno" }, g));
    el.append(h("ul", { class: "elenco" }, scheda.esercizi.filter((e) => e.giorno === g).map((es) => {
      const [ultimo, precedente] = storicoDi(es.nome);
      const letti = timer.leggiDurata(es.recupero);
      const secondi = letti || RECUPERO_PREDEFINITO;

      const testa = h("div", { class: "carico-testa" },
        h("div", { class: "riga-testo" },
          h("span", { class: "riga-titolo" }, es.nome),
          h("span", { class: "riga-sotto" }, obiettivo(es))),
        h("div", { class: "carico-ultimo" },
          h("span", { class: "cifra" }, ultimo ? kg(ultimo.carico) + (ultimo.ripetizioni ? ` × ${ultimo.ripetizioni}` : "") : "—"),
          h("span", { class: "riga-sotto" }, ultimo ? [
            dataBreve(ultimo.data),
            precedente && ultimo.carico !== precedente.carico ? " " : null,
            precedente && ultimo.carico !== precedente.carico ? variazione(ultimo.carico - precedente.carico, "kg", "su") : null,
          ] : "Nessun carico")));

      const azioni = h("div", { class: "carico-azioni" },
        h("button", { type: "button", class: "recupero-piccolo", "aria-label": `Avvia il recupero di ${es.nome}: ${timer.formato(secondi * 1000)}`,
          onclick: () => {
            timer.sbloccaAudio();
            timer.avvia("recupero", secondi * 1000, { etichetta: `Recupero: ${es.nome}`, link: "#/palestra/carichi", controlli: "regola" });
          } }, h("span", { "aria-hidden": "true" }, "▶ "), timer.formato(secondi * 1000)),
        h("button", { type: "button", class: "secondario aggiorna-carico",
          onclick: () => { inAggiornamento = inAggiornamento === es.id ? null : es.id; ctx.ricarica(); } },
          ultimo ? "Aggiorna" : "Segna il carico"));

      const avvisoRecupero = es.recupero && !letti
        ? h("p", { class: "avviso-recupero" },
            `Non riesco a leggere il recupero "${es.recupero}": uso ${timer.formato(RECUPERO_PREDEFINITO * 1000)}. Correggilo nella scheda.`)
        : null;

      let modulo = null;
      if (inAggiornamento === es.id) {
        const carico = inputNumero({ class: "carico", value: ultimo ? String(ultimo.carico).replace(".", ",") : "",
          placeholder: "—", "aria-label": `Nuovo carico per ${es.nome} in kg` });
        const rip = h("input", { type: "text", inputmode: "numeric", placeholder: "—",
          value: ultimo?.ripetizioni ?? "", "aria-label": "Ripetizioni" });
        modulo = h("div", { class: "modifica" },
          h("div", { class: "griglia-modifica" },
            h("label", { class: "campo campo-carico" }, h("span", { class: "etichetta" }, "Carico"),
              h("div", { class: "con-unita" }, carico, h("span", { class: "unita" }, "kg"))),
            h("label", { class: "campo" }, h("span", { class: "etichetta" }, "Ripetizioni"), rip)),
          h("div", { class: "azioni-modifica" },
            h("button", { type: "button", class: "secondario", onclick: () => { inAggiornamento = null; ctx.ricarica(); } }, "Annulla"),
            h("button", { type: "button", class: "primario", onclick: async () => {
              const c = leggiNumero(carico.value), r = leggiNumero(rip.value);
              if (c === null || c < 0) { avviso("Scrivi il carico in kg"); carico.focus(); return; }
              const voce = { data: oggi(), esercizio: es.nome, carico: c, ripetizioni: r !== null ? Math.round(r) : null, note: "" };
              // Se oggi l'avevi già aggiornato, correggo quello invece di aggiungerne un altro
              const diOggi = storicoDi(es.nome).find((x) => x.data === oggi());
              if (diOggi) await ctx.db.aggiorna({ ...diOggi, ...voce });
              else await ctx.db.aggiungi(REGISTRO, voce);
              inAggiornamento = null;
              avviso(`${es.nome}: ${kg(c)}`);
              ctx.ricarica();
            } }, "Salva")));
        setTimeout(() => carico.focus(), 50);
      }
      return h("li", { class: "carico-riga" }, testa, azioni, avvisoRecupero, modulo);
    })));
  }
  el.append(h("p", { class: "nota" }, "Quando alzi il carico tocca Aggiorna: il nuovo valore vale da oggi e lo ritrovi nei Progressi."));
}

// ================================================================ PROGRESSI
async function progressi(el, ctx) {
  const registro = await leggiRegistro(ctx.db);
  if (!registro.length) {
    el.append(vuoto("Qui vedrai i progressi dopo aver segnato i primi carichi.",
      h("a", { class: "bottone", href: "#/palestra/carichi" }, "Segna i carichi")));
    return;
  }
  // Un nome per esercizio (la grafia più recente), in ordine alfabetico
  const nomi = Object.values(ultimePerEsercizio(registro)).map((r) => r.esercizio)
    .sort((a, b) => a.localeCompare(b, "it"));
  // Se non hai scelto nulla, mostra l'ultimo esercizio che hai fatto
  const scelto = nomi.find((n) => chiave(n) === chiave(esercizioScelto || registro[0].esercizio));
  const punti = andamentoEsercizio(registro, scelto);
  const primo = punti[0].y, ultimo = punti.at(-1).y;
  const massimo = Math.max(...punti.map((p) => p.y));

  el.append(
    campo("Esercizio", h("select", { onchange: (e) => { esercizioScelto = e.target.value; ctx.ricarica(); } },
      nomi.map((n) => h("option", { value: n, selected: n === scelto }, n)))),
    h("section", { class: "gruppo" },
      h("div", { class: "cifra-grande" },
        h("span", { class: "etichetta" }, "Ultimo carico"),
        h("span", { class: "valore" }, kg(ultimo)),
        punti.length > 1 ? variazione(ultimo - primo, "kg", "su") : null,
        punti.length > 1 ? h("span", { class: "nota" }, `rispetto al ${dataBreve(punti[0].x)}`) : null),
      graficoLinea(punti, { unita: "kg" }),
      h("div", { class: "tre-colonne" },
        h("div", {}, h("span", { class: "etichetta" }, "Primo"), h("span", { class: "cifra" }, kg(primo))),
        h("div", {}, h("span", { class: "etichetta" }, "Massimo"), h("span", { class: "cifra" }, kg(massimo))),
        h("div", {}, h("span", { class: "etichetta" }, "Sessioni"), h("span", { class: "cifra" }, punti.length)))));

  const storico = registro.filter((r) => chiave(r.esercizio) === chiave(scelto));
  el.append(h("h2", {}, "Storico"),
    h("ul", { class: "elenco" }, storico.map((r) =>
      h("li", { class: "riga" },
        h("div", { class: "riga-testo" },
          h("span", { class: "riga-titolo" }, dataBreve(r.data)),
          r.note ? h("span", { class: "riga-sotto" }, r.note) : null),
        h("span", { class: "cifra" }, kg(r.carico) + (r.ripetizioni ? ` × ${r.ripetizioni}` : "")),
        h("button", { class: "elimina", type: "button", "aria-label": `Elimina registrazione del ${dataBreve(r.data)}`,
          onclick: async () => {
            if (await conferma(`Eliminare ${kg(r.carico)} del ${dataBreve(r.data)}?`)) {
              await ctx.db.elimina(r.id); ctx.ricarica();
            }
          } }, "×")))));

  // Panoramica di tutti gli esercizi
  el.append(h("h2", {}, "Tutti gli esercizi"),
    h("ul", { class: "elenco" }, nomi.map((n) => {
      const p = andamentoEsercizio(registro, n);
      return h("li", {},
        h("button", { type: "button", class: "riga riga-tocca",
          onclick: () => { esercizioScelto = n; ctx.ricarica(); window.scrollTo(0, 0); } },
          h("div", { class: "riga-testo" }, h("span", { class: "riga-titolo" }, n),
            h("span", { class: "riga-sotto" }, `${p.length} ${p.length === 1 ? "sessione" : "sessioni"}`)),
          h("span", { class: "cifra" }, kg(p.at(-1).y)),
          p.length > 1 ? variazione(p.at(-1).y - p[0].y, "kg", "su") : null));
    })));
}

// ================================================================ MISURE
async function misure(el, ctx) {
  const storico = await leggiMisure(ctx.db);

  /** Una sola voce per data: se esiste già, la completa con i nuovi valori. */
  const registra = async (data, valori) => {
    const esistente = storico.find((s) => s.data === data);
    if (esistente) await ctx.db.aggiorna({ ...esistente, valori: { ...esistente.valori, ...valori } });
    else await ctx.db.aggiungi(MISURE_DB, { data, valori });
  };

  // ---- Pesata di casa: veloce, solo il peso
  const salvaPesata = async () => {
    const v = leggiNumero(bozzaPesata.peso);
    if (v === null || v <= 0) { avviso("Scrivi il peso in kg"); return; }
    await registra(bozzaPesata.data, { [PESO_CASA]: v });
    bozzaPesata = { data: oggi(), peso: "" };
    avviso("Peso di casa salvato");
    ctx.ricarica();
  };
  el.append(h("section", { class: "gruppo" },
    h("h2", { class: "nel-gruppo" }, "Pesata di casa"),
    h("div", { class: "due-colonne" },
      campo("Peso (kg)", inputNumero({ placeholder: "—", value: bozzaPesata.peso,
        oninput: (e) => (bozzaPesata.peso = e.target.value) })),
      campo("Data", h("input", { type: "date", value: bozzaPesata.data,
        onchange: (e) => (bozzaPesata.data = e.target.value || oggi()) }))),
    h("button", { class: "primario", type: "button", onclick: salvaPesata }, "Salva peso")));

  // ---- Misure del nutrizionista
  const salva = async () => {
    const valori = {};
    for (const m of MISURE) {
      const v = leggiNumero(bozzaMisure.valori[m.chiave]);
      if (v !== null) valori[m.chiave] = v;
    }
    if (!Object.keys(valori).length) {
      avviso("Compila almeno una misura");
      return;
    }
    await registra(bozzaMisure.data, valori);
    bozzaMisure = { data: oggi(), valori: {} };
    avviso("Misure salvate");
    ctx.ricarica();
  };
  el.append(h("details", { class: "gruppo apribile", open: !storico.some((s) => MISURE.some((m) => s.valori[m.chiave] !== undefined)) },
    h("summary", {}, "Misure dal nutrizionista"),
    campo("Data", h("input", { type: "date", value: bozzaMisure.data,
      onchange: (e) => (bozzaMisure.data = e.target.value || oggi()) })),
    h("div", { class: "due-colonne" }, MISURE.map((m) =>
      campo(`${m.nome} (${m.unita})`, inputNumero({ placeholder: "—", value: bozzaMisure.valori[m.chiave] || "",
        oninput: (e) => (bozzaMisure.valori[m.chiave] = e.target.value) })))),
    h("p", { class: "nota" }, "Compila solo quelle che hai."),
    h("button", { class: "primario", type: "button", onclick: salva }, "Salva misure")));

  if (!storico.length) return;
  const puntiDi = (k) => storico.filter((s) => s.valori[k] !== undefined).map((s) => ({ x: s.data, y: s.valori[k] }));

  // ---- Peso: le due bilance nello stesso grafico
  const casa = puntiDi(PESO_CASA), nutr = puntiDi("peso");
  if (casa.length || nutr.length) {
    const riquadro = (nome, punti) => punti.length
      ? h("div", { class: "cifra-grande" },
          h("span", { class: "etichetta" }, nome),
          h("span", { class: "valore" }, kg(punti.at(-1).y)),
          punti.length > 1 ? variazione(punti.at(-1).y - punti[0].y, "kg", null) : null,
          h("span", { class: "nota" }, punti.length > 1 ? `${dataBreve(punti.at(-1).x)}, dal ${dataBreve(punti[0].x)}` : dataBreve(punti.at(-1).x)))
      : null;
    el.append(h("section", { class: "gruppo misura" },
      h("div", { class: "due-colonne" }, riquadro("Bilancia di casa", casa), riquadro("Nutrizionista", nutr)),
      graficoLinee([
        { nome: "Bilancia di casa", punti: casa, classe: "b" },
        { nome: "Nutrizionista", punti: nutr },
      ], { unita: "kg" })));
  }

  // ---- Le altre misure del nutrizionista
  for (const m of MISURE.filter((x) => x.chiave !== "peso")) {
    const punti = puntiDi(m.chiave);
    if (!punti.length) continue;
    const ultimo = punti.at(-1).y;
    el.append(h("section", { class: "gruppo misura" },
      h("div", { class: "cifra-grande" },
        h("span", { class: "etichetta" }, m.nome),
        h("span", { class: "valore" }, `${numero(ultimo)} ${m.unita}`),
        punti.length > 1 ? variazione(ultimo - punti[0].y, m.unita, m.meglio) : null,
        punti.length > 1 ? h("span", { class: "nota" }, `dal ${dataBreve(punti[0].x)}`) : null),
      graficoLinea(punti, { unita: m.unita })));
  }

  const descrivi = (s) => [
    s.valori[PESO_CASA] !== undefined ? `Casa ${numero(s.valori[PESO_CASA])} kg` : null,
    ...MISURE.filter((m) => s.valori[m.chiave] !== undefined)
      .map((m) => `${m.chiave === "peso" ? "Peso nutrizionista" : m.nome} ${numero(s.valori[m.chiave])} ${m.unita}`),
  ].filter(Boolean).join(", ");

  el.append(h("h2", {}, "Storico"),
    h("ul", { class: "elenco" }, [...storico].reverse().map((s) =>
      h("li", { class: "riga" },
        h("div", { class: "riga-testo" },
          h("span", { class: "riga-titolo" }, dataBreve(s.data)),
          h("span", { class: "riga-sotto" }, descrivi(s))),
        h("button", { class: "elimina", type: "button", "aria-label": `Elimina misure del ${dataBreve(s.data)}`,
          onclick: async () => {
            if (await conferma(`Eliminare le misure del ${dataBreve(s.data)}?`)) {
              await ctx.db.elimina(s.id); ctx.ricarica();
            }
          } }, "×")))));
}

// ================================================================ SCHEDE
let esercizioInModifica = null;   // id dell'esercizio aperto in modifica
async function schede(el, ctx) {
  const tutte = await leggiSchede(ctx.db);
  const registro = await leggiRegistro(ctx.db);

  const formNuova = () => {
    const nome = h("input", { type: "text", placeholder: "es. Scheda novembre", required: true });
    const inizio = h("input", { type: "date", value: oggi() });
    return h("details", { class: "gruppo apribile", open: !tutte.length },
      h("summary", {}, "Nuova scheda"),
      campo("Nome", nome),
      campo("Inizio", inizio),
      h("button", { class: "primario", type: "button", onclick: async () => {
        if (!nome.value.trim()) { avviso("Dai un nome alla scheda"); nome.focus(); return; }
        schedaScelta = await ctx.db.aggiungi(SCHEDE, {
          nome: nome.value.trim(), dataInizio: inizio.value || oggi(), note: "", esercizi: [] });
        avviso("Scheda creata");
        ctx.ricarica();
      } }, "Crea scheda"));
  };

  if (!tutte.length) {
    el.append(formNuova());
    return;
  }

  const scheda = tutte.find((s) => s.id === schedaScelta) || tutte[0];
  if (tutte.length > 1) {
    el.append(campo("Scheda", h("select", {
      onchange: (e) => { schedaScelta = Number(e.target.value); esercizioInModifica = null; ctx.ricarica(); },
    }, tutte.map((s) => h("option", { value: s.id, selected: s.id === scheda.id }, `${s.nome} (dal ${dataBreve(s.dataInizio)})`)))));
  }

  const salvaScheda = async () => { await ctx.db.aggiorna(scheda); ctx.ricarica(); };

  // Nomi già usati: suggeriti mentre scrivi, così restano sempre uguali
  const nomiNoti = [...new Set([...tutte.flatMap((s) => s.esercizi.map((e) => e.nome)), ...registro.map((r) => r.esercizio)])]
    .sort((a, b) => a.localeCompare(b, "it"));
  const giorni = giorniDi(scheda);

  el.append(intestazioneModificabile(scheda, ctx, "scheda"),
    h("datalist", { id: "lista-giorni" }, giorni.map((g) => h("option", { value: g }))),
    h("datalist", { id: "lista-esercizi" }, nomiNoti.map((n) => h("option", { value: n }))));

  const modificaEsercizio = (e) => formModifica({
    valori: { ...e, serie: e.serie === "" || e.serie === null ? "" : String(e.serie) },
    campi: [
      { chiave: "nome", etichetta: "Esercizio", attributi: { list: "lista-esercizi" } },
      { chiave: "giorno", etichetta: "Giorno", attributi: { list: "lista-giorni" } },
      { chiave: "serie", etichetta: "Serie", attributi: { inputmode: "numeric" } },
      { chiave: "ripetizioni", etichetta: "Ripetizioni" },
      { chiave: "recupero", etichetta: "Recupero" },
      { chiave: "note", etichetta: "Note del trainer", intera: true },
    ],
    extra: bottoniSposta(async (delta) => {
      if (spostaNelGruppo(scheda.esercizi, e, "giorno", delta)) await salvaScheda();
    }),
    annulla: () => { esercizioInModifica = null; ctx.ricarica(); },
    salva: async (m) => {
      if (!m.nome.trim() || !m.giorno.trim()) { avviso("Indica giorno ed esercizio"); return; }
      // Se il nuovo nome coincide con un altro esercizio già usato, prende la sua grafia
      const nome = nomiNoti.find((n) => chiave(n) === chiave(m.nome) && chiave(n) !== chiave(e.nome)) || m.nome.trim();
      if (nome !== e.nome) {
        const vecchi = registro.filter((r) => chiave(r.esercizio) === chiave(e.nome));
        if (vecchi.length && await conferma(
          `Hai ${vecchi.length} ${vecchi.length === 1 ? "carico registrato" : "carichi registrati"} come "${e.nome}". ` +
          `Vuoi correggere anche ${vecchi.length === 1 ? "quello" : "quelli"} in "${nome}"? Così i progressi restano uniti.`)) {
          for (const r of vecchi) await ctx.db.aggiorna({ ...r, esercizio: nome });
        }
      }
      Object.assign(e, { nome, giorno: m.giorno.trim(), serie: leggiNumero(m.serie) ?? "",
        ripetizioni: m.ripetizioni.trim(), recupero: m.recupero.trim(), note: m.note.trim() });
      esercizioInModifica = null;
      avviso("Esercizio aggiornato");
      await salvaScheda();
    },
  });

  if (!giorni.length) el.append(h("p", { class: "nota" }, "Nessun esercizio: aggiungi il primo qui sotto."));
  else el.append(h("p", { class: "nota" }, "Tocca un esercizio per modificarlo o spostarlo."));
  for (const g of giorni) {
    el.append(h("h3", { class: "titolo-giorno" }, g),
      h("ul", { class: "elenco" }, scheda.esercizi.filter((e) => e.giorno === g).map((e) =>
        e.id === esercizioInModifica
          ? h("li", {}, modificaEsercizio(e))
          : h("li", { class: "riga-con-azione" },
              h("button", { type: "button", class: "riga riga-tocca", "aria-label": `Modifica ${e.nome}`,
                onclick: () => { esercizioInModifica = e.id; ctx.ricarica(); } },
                h("div", { class: "riga-testo" },
                  h("span", { class: "riga-titolo" }, e.nome),
                  h("span", { class: "riga-sotto" }, [obiettivo(e), e.note].filter(Boolean).join(". ")))),
              h("button", { class: "elimina", type: "button", "aria-label": `Elimina ${e.nome}`,
                onclick: async () => {
                  if (await conferma(`Togliere ${e.nome} dalla scheda?`)) {
                    scheda.esercizi = scheda.esercizi.filter((x) => x.id !== e.id);
                    await salvaScheda();
                  }
                } }, "×")))));
  }

  if (!bozzaEsercizio.giorno) bozzaEsercizio.giorno = giorni.at(-1) || "Giorno A";
  const b = bozzaEsercizio;
  const legato = (k, attr = {}) => h("input", { type: "text", value: b[k], ...attr, oninput: (e) => (b[k] = e.target.value) });

  el.append(h("section", { class: "gruppo" },
    h("h2", { class: "nel-gruppo" }, "Aggiungi esercizio"),
    h("div", { class: "due-colonne" },
      campo("Giorno", legato("giorno", { list: "lista-giorni", placeholder: "es. Giorno A" })),
      campo("Esercizio", legato("nome", { list: "lista-esercizi", placeholder: "es. Panca piana", autocapitalize: "sentences" }))),
    h("div", { class: "tre-colonne" },
      campo("Serie", legato("serie", { inputmode: "numeric" })),
      campo("Ripetizioni", legato("ripetizioni")),
      campo("Recupero", legato("recupero", { placeholder: "90\"" }))),
    campo("Note del trainer", legato("note", { placeholder: "Facoltative" })),
    h("button", { class: "primario", type: "button", onclick: async () => {
      if (!b.giorno.trim() || !b.nome.trim()) { avviso("Indica giorno ed esercizio"); return; }
      // Se il nome coincide con uno già usato (maiuscole a parte), usa quella grafia
      const nome = nomiNoti.find((n) => chiave(n) === chiave(b.nome)) || b.nome.trim();
      scheda.esercizi.push({ id: nuovoId(), giorno: b.giorno.trim(), nome,
        serie: leggiNumero(b.serie) ?? "", ripetizioni: b.ripetizioni.trim(),
        recupero: b.recupero.trim(), note: b.note.trim() });
      bozzaEsercizio = { ...b, nome: "", note: "" }; // giorno, serie e ripetizioni restano: comodo per inserirne tanti
      avviso(`${nome} aggiunto`);
      await salvaScheda();
    } }, "Aggiungi alla scheda")));

  el.append(formNuova(),
    h("div", { class: "azioni-secondarie" },
      h("button", { type: "button", class: "secondario", onclick: async () => {
        const id = await ctx.db.aggiungi(SCHEDE, {
          nome: `${scheda.nome} (copia)`, dataInizio: oggi(), note: scheda.note,
          esercizi: scheda.esercizi.map((e) => ({ ...e, id: nuovoId() })) });
        schedaScelta = id;
        avviso("Scheda duplicata: modifica solo ciò che cambia");
        ctx.ricarica();
      } }, "Duplica scheda"),
      h("button", { type: "button", class: "secondario pericolo", onclick: async () => {
        if (await conferma(`Eliminare "${scheda.nome}"? I carichi già registrati restano.`)) {
          await ctx.db.elimina(scheda.id); schedaScelta = null; ctx.ricarica();
        }
      } }, "Elimina scheda")));
}

// ================================================================ HOME
async function riepilogo(ctx) {
  const storico = await leggiMisure(ctx.db);
  const registro = await leggiRegistro(ctx.db);
  // Il peso più recente, da qualunque bilancia
  const pesate = storico.flatMap((s) => [
    s.valori[PESO_CASA] !== undefined ? { data: s.data, peso: s.valori[PESO_CASA], fonte: "casa" } : null,
    s.valori.peso !== undefined ? { data: s.data, peso: s.valori.peso, fonte: "nutrizionista" } : null,
  ].filter(Boolean)).sort((a, b) => a.data.localeCompare(b.data));
  const ultimaPesata = pesate.at(-1);
  const ultimo = registro[0]?.data;
  const quando = ultimo === undefined ? "Mai" : giorniFa(ultimo) === 0 ? "Oggi"
    : giorniFa(ultimo) === 1 ? "Ieri" : `${giorniFa(ultimo)} giorni fa`;
  return h("div", { class: "corpo-home" },
    h("div", { class: "due-colonne" },
      h("div", {}, h("span", { class: "etichetta" }, ultimaPesata ? `Peso (${ultimaPesata.fonte})` : "Peso"),
        h("span", { class: "cifra" }, ultimaPesata ? kg(ultimaPesata.peso) : "—")),
      h("div", {}, h("span", { class: "etichetta" }, "Ultimo carico aggiornato"), h("span", { class: "cifra" }, quando))),
    h("a", { class: "bottone", href: "#/palestra/carichi" }, "Vedi i carichi"));
}

export default {
  id: "palestra",
  nome: "Palestra",
  colore: "var(--palestra)",
  icona: '<svg viewBox="0 0 24 24"><path d="M6.5 6.5v11M3.5 9.5v5M17.5 6.5v11M20.5 9.5v5M6.5 12h11"/></svg>',
  sezioni: [
    { id: "carichi", nome: "Carichi", render: carichi },
    { id: "progressi", nome: "Progressi", render: progressi },
    { id: "misure", nome: "Misure", render: misure },
    { id: "schede", nome: "Schede", render: schede },
  ],
  riepilogo,
};
