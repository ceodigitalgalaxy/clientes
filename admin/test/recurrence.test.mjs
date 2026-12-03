/* Regras da repetição de demandas e conteúdos. Rode: node admin/test/recurrence.test.mjs */

import assert from "node:assert/strict";
import { recurrenceDates, weekdaysLabel, weekdayOf, MAX_OCCURRENCES } from "../../site/admin/js/domain/recurrence.js";

let n = 0;
const check = (label, fn) => { fn(); n += 1; console.log(`✔ ${label}`); };

check("Toda sexta de 01/12/2026 a 31/12/2026: as 4 sextas", () => {
  const r = recurrenceDates({ mode: "semanal", weekdays: [5], from: "2026-12-01", until: "2026-12-31" });
  assert.deepEqual(r.errors, {});
  assert.deepEqual(r.dates, ["2026-12-04", "2026-12-11", "2026-12-18", "2026-12-25"]);
  assert.ok(r.dates.every((d) => weekdayOf(d) === 5));
  assert.equal(r.label, "toda sexta");
});

check("Vários dias da semana: segunda e quinta, em ordem e incluindo as pontas", () => {
  const r = recurrenceDates({ mode: "semanal", weekdays: [4, 1], from: "2026-12-07", until: "2026-12-17" });
  assert.deepEqual(r.dates, ["2026-12-07", "2026-12-10", "2026-12-14", "2026-12-17"]);
  assert.equal(r.label, "toda segunda e quinta");
});

check("Nomes: todo sábado / toda segunda, quarta e sexta", () => {
  assert.equal(weekdaysLabel([6]), "todo sábado");
  assert.equal(weekdaysLabel([5, 1, 3]), "toda segunda, quarta e sexta");
  assert.equal(weekdaysLabel([]), "");
});

check("Datas escolhidas: sem repetir, em ordem", () => {
  const r = recurrenceDates({ mode: "datas", dates: ["2026-12-20", "2026-12-05", "2026-12-20", ""] });
  assert.deepEqual(r.errors, {});
  assert.deepEqual(r.dates, ["2026-12-05", "2026-12-20"]);
});

check("Erros: sem dia, fim antes do início, data inválida, só 1 data", () => {
  assert.ok(recurrenceDates({ mode: "semanal", weekdays: [], from: "2026-12-01", until: "2026-12-31" }).errors.weekdays);
  assert.ok(recurrenceDates({ mode: "semanal", weekdays: [5], from: "2026-12-10", until: "2026-12-01" }).errors.until);
  assert.ok(recurrenceDates({ mode: "semanal", weekdays: [5], from: "2026-02-30", until: "2026-12-01" }).errors.from);
  assert.ok(recurrenceDates({ mode: "datas", dates: ["2026-12-05"] }).errors.dates);
  assert.ok(recurrenceDates({ mode: "datas", dates: ["2026-12-05", "2026-13-01"] }).errors.dates);
  assert.ok(recurrenceDates({}).errors.mode);
  assert.deepEqual(recurrenceDates({ mode: "semanal", weekdays: [5], from: "2026-12-07", until: "2026-12-10" }).errors.weekdays, "Nenhum desses dias cai no período escolhido.");
});

check("Limites: até 1 ano e no máximo 60 de uma vez", () => {
  assert.ok(recurrenceDates({ mode: "semanal", weekdays: [5], from: "2026-12-01", until: "2028-01-10" }).errors.until);
  const daily = recurrenceDates({ mode: "semanal", weekdays: [0, 1, 2, 3, 4, 5, 6], from: "2026-12-01", until: "2027-03-01" });
  assert.match(daily.errors.until, new RegExp(`No máximo ${MAX_OCCURRENCES}`));
  assert.deepEqual(daily.dates, []);
  const year = recurrenceDates({ mode: "semanal", weekdays: [5], from: "2026-12-01", until: "2027-11-30" });
  assert.equal(year.dates.length, 52, "toda sexta por um ano cabe");
});

console.log(`\n${n} verificações ok`);
