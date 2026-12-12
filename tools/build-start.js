// Сборка стартового курса из таблиц:  node tools/build-start.js
//
//   data/start/start.csv      — одна строка = одно слово на всех языках сразу.
//                                Столбцы: Глава; Станция; Категория; ru; en; no; ja; …
//                                Синонимы в ячейке — через «|» (или «;» внутри кавычек).
//   data/start/languages.csv  — код языка; название по-русски; самоназвание.
//
// Новый язык = новый столбец в start.csv + строка в languages.csv.
// Язык без столбца остаётся в списке (название, голос), но стартового курса для него нет («скоро»).
// Результат — web/words/start.js (его подключает web/index.html). Руками его не править.
const fs = require("fs");
const path = require("path");
const root = path.resolve(__dirname, "..");

function parseCSV(text) {
  text = text.replace(/^﻿/, "");
  const first = text.split(/\r?\n/)[0] || "";
  const d = [";", "\t", ","].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  const rows = []; let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"' && cell === "") q = true;
    else if (c === d) { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += c;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(x => x.trim() !== ""));
}
const clean = s => String(s || "").split(/[|;]/).map(x => x.trim()).filter(Boolean).join("|");
const CATS = ["verbs", "adj", "nouns", "adv", "pron", "q", "nums", "other", "phr"];

const langRows = parseCSV(fs.readFileSync(path.join(root, "data/start/languages.csv"), "utf8")).slice(1);
const langs = Object.fromEntries(langRows.map(([code, name, self]) => [code.trim(), { name: name.trim(), self: self.trim() }]));

const rows = parseCSV(fs.readFileSync(path.join(root, "data/start/start.csv"), "utf8"));
const head = rows[0].map(h => h.trim());
const iCh = head.indexOf("Глава"), iSt = head.indexOf("Станция"), iCat = head.indexOf("Категория");
const langCols = head.map((h, i) => [h, i]).filter(([h]) => langs[h]);
if (iCh < 0 || iSt < 0 || iCat < 0) throw new Error("В первой строке нужны столбцы: Глава; Станция; Категория");

const sections = [], words = Object.fromEntries(langCols.map(([c]) => [c, {}])), problems = [];
rows.slice(1).forEach((r, n) => {
  const line = n + 2, id = `c${n + 1}`;
  const ch = (r[iCh] || "").trim(), st = (r[iSt] || "").trim(), cat = (r[iCat] || "").trim();
  if (!ch || !st) return problems.push(`строка ${line}: пустая «Глава» или «Станция»`);
  if (!CATS.includes(cat)) problems.push(`строка ${line}: неизвестная категория «${cat}» (можно: ${CATS.join(", ")})`);
  let sec = sections.find(s => s.title === ch);
  if (!sec) { sec = { title: ch, levels: [] }; sections.push(sec); }
  let lv = sec.levels.find(l => l.title === st);
  if (!lv) { lv = { id: `s${sections.indexOf(sec) + 1}-${cat}-${sec.levels.length + 1}`, title: st, cat, concepts: [] }; sec.levels.push(lv); }
  lv.concepts.push(id);
  langCols.forEach(([code, i]) => { const v = clean(r[i]); if (v) words[code][id] = v; else problems.push(`строка ${line}: нет слова для «${code}»`); });
});

const out = `/* СГЕНЕРИРОВАНО из data/start/start.csv и data/start/languages.csv командой: node tools/build-start.js
   Руками не править — изменения вносите в таблицы и пересоберите. */
window.TEMPLATE = ${JSON.stringify({ name: "Старт", sections })};
window.LANGS = window.LANGS || {};
${Object.keys(langs).map(code => `window.LANGS[${JSON.stringify(code)}] = ${JSON.stringify({ name: langs[code].name, self: langs[code].self, words: words[code] || {} })};`).join("\n")}
`;
fs.writeFileSync(path.join(root, "web/words/start.js"), out);
const total = sections.reduce((a, s) => a + s.levels.reduce((b, l) => b + l.concepts.length, 0), 0);
console.log(`Готово: web/words/start.js — глав ${sections.length}, станций ${sections.reduce((a, s) => a + s.levels.length, 0)}, слов ${total}, языков ${langCols.length} (${langCols.map(([c]) => c).join(", ")})`);
sections.forEach(s => s.levels.forEach(l => console.log(`  ${s.title} → ${l.title} [${l.cat}]: ${l.concepts.length}`)));
if (problems.length) { console.log("\nВнимание:"); problems.forEach(p => console.log("  " + p)); }
