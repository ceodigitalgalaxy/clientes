/* Repetir demanda ou conteúdo ("carrossel toda sexta").
   Duas formas:
     semanal → dias da semana marcados, de uma data até outra (no máximo 1 ano)
     datas   → datas escolhidas uma a uma no calendário
   Devolve as datas (AAAA-MM-DD, em ordem, sem repetir) ou os erros por campo. */

export const WEEKDAYS = [[1, "Seg", "segunda"], [2, "Ter", "terça"], [3, "Qua", "quarta"], [4, "Qui", "quinta"], [5, "Sex", "sexta"], [6, "Sáb", "sábado"], [0, "Dom", "domingo"]];
export const MAX_OCCURRENCES = 60;

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const parse = (iso) => {
  if (!ISO.test(String(iso || ""))) return null;
  const [y, m, d] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d ? date : null;
};
const isoOf = (date) => date.toISOString().slice(0, 10);
export const addDays = (iso, n) => { const d = parse(iso); d.setUTCDate(d.getUTCDate() + n); return isoOf(d); };
export const weekdayOf = (iso) => parse(iso)?.getUTCDay() ?? null;

/** "toda sexta", "toda segunda e quinta", "todo sábado e domingo" */
export function weekdaysLabel(days = []) {
  const names = WEEKDAYS.filter(([n]) => days.includes(n)).map(([, , long]) => long);
  if (!names.length) return "";
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} e ${names.at(-1)}`;
  const male = names.length === 1 && (names[0] === "sábado" || names[0] === "domingo");
  return `${male ? "todo" : "toda"} ${list}`;
}

/**
 * @param {{ mode: "semanal"|"datas", weekdays?: number[], from?: string, until?: string, dates?: string[] }} input
 * @returns {{ dates: string[], errors: Record<string,string>, label: string }}
 */
export function recurrenceDates(input = {}) {
  const errors = {};
  let dates = [];
  let label = "";
  if (input.mode === "datas") {
    const list = (input.dates || []).map((x) => String(x || "").trim()).filter(Boolean);
    if (list.some((x) => !parse(x))) errors.dates = "Confira as datas.";
    dates = [...new Set(list.filter((x) => parse(x)))].sort();
    if (!errors.dates && dates.length < 2) errors.dates = "Escolha pelo menos 2 datas.";
    label = `${dates.length} datas escolhidas`;
  } else if (input.mode === "semanal") {
    const days = [...new Set((input.weekdays || []).map(Number))].filter((n) => Number.isInteger(n) && n >= 0 && n <= 6);
    if (!days.length) errors.weekdays = "Marque pelo menos um dia da semana.";
    const from = parse(input.from);
    const until = parse(input.until);
    if (!from) errors.from = "Informe a data de início.";
    if (!until) errors.until = "Informe até quando repete.";
    else if (from && until < from) errors.until = "Precisa ser depois do início.";
    else if (from && until > parse(addDays(isoOf(from), 366))) errors.until = "No máximo 1 ano de repetição.";
    if (!Object.keys(errors).length) {
      for (let d = isoOf(from); d <= isoOf(until); d = addDays(d, 1)) if (days.includes(weekdayOf(d))) dates.push(d);
      if (!dates.length) errors.weekdays = "Nenhum desses dias cai no período escolhido.";
    }
    label = weekdaysLabel(days);
  } else {
    errors.mode = "Escolha como repetir.";
  }
  if (dates.length > MAX_OCCURRENCES) errors[input.mode === "datas" ? "dates" : "until"] = `No máximo ${MAX_OCCURRENCES} de uma vez (deu ${dates.length}). Encurte o período.`;
  return { dates: Object.keys(errors).length ? [] : dates, errors, label };
}
