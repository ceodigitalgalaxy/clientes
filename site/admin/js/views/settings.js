/* Configurações: aparência (tema e menu, valem para este aparelho) e atalhos
   para os cadastros do painel conforme o perfil. */

import { $, esc } from "../../../js/lib/dom.js?v=1bf7e9202c";
import { icon } from "../../../js/lib/icons.js?v=1bf7e9202c";
import { passwordProblem } from "../../../js/domain/accounts.js?v=1bf7e9202c";

const THEMES = [["auto", "Igual ao aparelho"], ["claro", "Claro"], ["escuro", "Escuro"]];

export function setupSettings({ state, setTheme, readTheme, auth, toast }) {
  const root = $("#settings");

  function show() {
    const theme = readTheme();
    const link = (href, ic, title, text) => `<a class="set-link" href="${href}"><span class="set-link__icon">${icon(ic)}</span><span><b>${esc(title)}</b><small>${esc(text)}</small></span>${icon("chevronRight")}</a>`;
    const fin = state.can.finance ? `
      <section class="pcard set-card" aria-labelledby="set-fin"><h2 class="pcard__title" id="set-fin">Financeiro</h2>
        ${link("#/financeiro?aba=contas", "wallet", "Contas e saldos", "Onde o dinheiro fica, saldo inicial e início do histórico")}
        ${state.can.finmanage ? link("#/financeiro?aba=categorias", "tag", "Categorias", "Categorias de entradas e despesas") : ""}
        ${link("#/financeiro?aba=metas", "target", "Metas e limite do MEI", "Faturamento, resultado e tetos de gasto")}
        ${link("#/contratos", "repeat", "Recorrências", "Mensalidades de clientes e assinaturas")}
      </section>` : "";
    const team = state.can.admin || state.can.edit ? `
      <section class="pcard set-card" aria-labelledby="set-team"><h2 class="pcard__title" id="set-team">Agência</h2>
        ${state.can.admin ? link("#/equipe", "user", "Equipe e permissões", "Quem acessa o painel e o que cada um vê") : ""}
        ${state.can.edit ? link("#/importar", "download", "Importar por planilha", "Conteúdos do calendário e anúncios") : ""}
      </section>` : "";
    root.innerHTML = `
      <section class="pcard set-card" aria-labelledby="set-look"><h2 class="pcard__title" id="set-look">Aparência</h2>
        <fieldset class="set-theme"><legend class="field__label">Tema</legend>
          ${THEMES.map(([k, l]) => `<label class="set-theme__opt"><input type="radio" name="theme" value="${k}"${theme === k ? " checked" : ""}><span class="set-theme__swatch set-theme__swatch--${k}" aria-hidden="true"></span><span>${esc(l)}</span></label>`).join("")}
        </fieldset>
        <p class="field__hint">Vale para este aparelho. O botão ${icon("moon")} no topo alterna rápido entre claro e escuro.</p>
      </section>
      <section class="pcard set-card" aria-labelledby="set-pass"><h2 class="pcard__title" id="set-pass">Minha senha</h2>
        <form class="set-pass" data-set-pass novalidate>
          <label class="field"><span class="field__label">Senha atual</span><input class="field__input" type="password" name="current" autocomplete="current-password" required></label>
          <label class="field"><span class="field__label">Senha nova</span><input class="field__input" type="password" name="next" autocomplete="new-password" minlength="6" required></label>
          <label class="field"><span class="field__label">Repita a senha nova</span><input class="field__input" type="password" name="again" autocomplete="new-password" required></label>
          <p class="form-error" role="alert" hidden></p>
          <button class="btn btn--primary" type="submit">Trocar senha</button>
        </form>
        <p class="field__hint">Pelo menos 6 caracteres, sem o seu nome de usuário. Os outros aparelhos onde você entrou precisam entrar de novo.</p>
      </section>
      ${fin}${team}`;
  }
  root.addEventListener("change", (event) => { if (event.target.name === "theme") setTheme(event.target.value); });
  root.addEventListener("submit", async (event) => {
    const form = event.target.closest("[data-set-pass]");
    if (!form) return;
    event.preventDefault();
    const err = form.querySelector(".form-error");
    const say = (msg) => { err.textContent = msg; err.hidden = !msg; };
    const { current, next, again } = Object.fromEntries(new FormData(form));
    if (!current) return say("Digite a senha atual.");
    const problem = passwordProblem(next, auth.user?.username || "");
    if (problem) return say(problem);
    if (next !== again) return say("As duas senhas novas não são iguais.");
    say("");
    const button = form.querySelector("[type=submit]");
    button.disabled = true;
    try { await auth.changePassword(current, next); form.reset(); toast("Senha trocada", "success"); }
    catch (error) { say(error.message); }
    finally { button.disabled = false; }
  });

  return { show };
}
