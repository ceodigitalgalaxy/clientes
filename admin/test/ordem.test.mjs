/* Ordem de urgência das demandas. Rode: node admin/test/ordem.test.mjs */

import assert from "node:assert/strict";
import { urgencyCompare, isPinned } from "../../site/admin/js/domain/tasks.js";

let n = 0;
const check = (label, fn) => { fn(); n += 1; console.log(`✔ ${label}`); };
const day = (d) => new Date(Date.now() + d * 86400000).toISOString();
const t = (title, extra = {}) => ({ title, status: "a_fazer", priority: "media", position: 0, due_at: null, ...extra });
const order = (list) => [...list].sort(urgencyCompare).map((x) => x.title);

check("Urgente fixa no topo, depois a mais atrasada, depois a que vence antes, sem prazo por último", () => {
  const list = [
    t("sem prazo"), t("vence em 5 dias", { due_at: day(5) }), t("atrasada 1 dia", { due_at: day(-1) }),
    t("urgente sem prazo", { priority: "urgente" }), t("atrasada 10 dias", { due_at: day(-10) }), t("vence amanhã", { due_at: day(1) }),
    t("urgente daqui a 9 dias", { priority: "urgente", due_at: day(9) })
  ];
  assert.deepEqual(order(list), ["urgente daqui a 9 dias", "urgente sem prazo", "atrasada 10 dias", "atrasada 1 dia", "vence amanhã", "vence em 5 dias", "sem prazo"]);
});

check("Mesmo prazo: alta antes de média e baixa; depois a ordem manual", () => {
  const same = day(2);
  const list = [t("baixa", { due_at: same, priority: "baixa" }), t("media 2", { due_at: same, position: 2 }), t("alta", { due_at: same, priority: "alta" }), t("media 1", { due_at: same, position: 1 })];
  assert.deepEqual(order(list), ["alta", "media 1", "media 2", "baixa"]);
});

check("Concluídas vão para o fim (a entregue mais recente primeiro) e não ficam fixadas", () => {
  const list = [t("feita antes", { status: "concluido", completed_at: day(-3) }), t("aberta", { due_at: day(30) }),
    t("urgente feita", { status: "concluido", priority: "urgente", completed_at: day(-1) })];
  assert.deepEqual(order(list), ["aberta", "urgente feita", "feita antes"]);
  assert.equal(isPinned(list[2]), false);
  assert.equal(isPinned(t("x", { priority: "urgente" })), true);
});

console.log(`\n${n} verificações ok`);
