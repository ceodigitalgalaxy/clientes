/* Configurações: aparência (tema e menu, valem para este aparelho) e atalhos
   para os cadastros do painel conforme o perfil. */

import { $, esc } from "../../../js/lib/dom.js?v=f66692ed44";
import { icon } from "../../../js/lib/icons.js?v=f66692ed44";
import { passwordProblem } from "../../../js/domain/accounts.js?v=f66692ed44";

const initialsOf = (name) => String(name || "?").trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "?";
const THEMES = [["auto", "Igual ao aparelho"], ["claro", "Claro"], ["escuro", "Escuro"]];

export function setupSettings({ state, setTheme, readTheme, auth, toast, api, onProfile = () => {} }) {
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
    const mine = state.team.find((m) => m.user_id === state.me?.user_id);
    const myName = (state.me?.name || "").trim();
    const photo = mine?.photo;
    // Duas colunas alinhadas: à esquerda o que é seu (perfil, senha e, abaixo, aparência);
    // à direita os atalhos da agência. No celular vira uma coluna, na mesma ordem.
    root.innerHTML = `
      <div class="set-col" aria-label="Sua conta">
      <section class="pcard set-card set-profile" id="meu-perfil" aria-labelledby="set-me"><h2 class="pcard__title" id="set-me">Meu perfil</h2>
        <form class="set-me" data-set-me novalidate>
          <div class="set-me__photo">
            <span class="set-me__preview" data-me-preview>${photo ? `<img src="${esc(photo)}" alt="Sua foto">` : `<span aria-hidden="true">${esc(initialsOf(myName || auth.user?.username))}</span>`}</span>
            <div class="set-me__photo-side">
              <span class="set-me__photo-label">Foto</span>
              <span class="set-me__photo-hint">JPG, PNG ou WEBP</span>
              <div class="set-me__photo-actions">
              <label class="btn btn--ghost btn--sm set-me__pick">${icon("camera")}<span>${photo ? "Trocar foto" : "Pôr foto"}</span><input class="visually-hidden" type="file" name="photo" accept="image/png,image/jpeg,image/webp"></label>
              ${photo ? `<button class="btn btn--ghost btn--sm set-me__remove" type="button" data-me-remove>Tirar foto</button>` : ""}
              </div>
            </div>
          </div>
          <label class="field"><span class="field__label">Seu nome</span><input class="field__input" name="name" maxlength="80" autocomplete="name" value="${esc(myName)}" placeholder="Como a equipe te chama" required></label>
          <p class="form-error" role="alert" hidden></p>
          <div class="form-actions"><button class="btn btn--primary" type="submit">Salvar perfil</button></div>
        </form>
        <p class="field__hint">Aparece nos cartões das demandas, nos comentários e em quem é responsável. Você entra com o usuário <b>${esc(auth.user?.username || "")}</b>, que não muda.</p>
      </section>
      <section class="pcard set-card" aria-labelledby="set-pass"><h2 class="pcard__title" id="set-pass">Minha senha</h2>
        <form class="set-pass" data-set-pass novalidate>
          <label class="field set-pass__current"><span class="field__label">Senha atual</span><input class="field__input" type="password" name="current" autocomplete="current-password" required></label>
          <label class="field"><span class="field__label">Senha nova</span><input class="field__input" type="password" name="next" autocomplete="new-password" minlength="6" required></label>
          <label class="field"><span class="field__label">Repita a senha nova</span><input class="field__input" type="password" name="again" autocomplete="new-password" required></label>
          <p class="form-error" role="alert" hidden></p>
          <div class="form-actions"><button class="btn btn--primary" type="submit">Trocar senha</button></div>
        </form>
        <p class="field__hint">Pelo menos 6 caracteres, sem o seu nome de usuário. Os outros aparelhos onde você entrou precisam entrar de novo.</p>
      </section>
      <section class="pcard set-card" aria-labelledby="set-look"><h2 class="pcard__title" id="set-look">Aparência</h2>
        <fieldset class="set-theme"><legend class="field__label">Tema</legend>
          ${THEMES.map(([k, l]) => `<label class="set-theme__opt"><input type="radio" name="theme" value="${k}"${theme === k ? " checked" : ""}><span class="set-theme__swatch set-theme__swatch--${k}" aria-hidden="true"></span><span>${esc(l)}</span></label>`).join("")}
        </fieldset>
        <p class="field__hint">Vale para este aparelho. O botão ${icon("moon")} no topo alterna rápido entre claro e escuro.</p>
      </section>
      </div>
      ${fin || team ? `<div class="set-col" aria-label="Agência">${fin}${team}</div>` : ""}`;
    // Vindo do aviso "sem nome" ou do menu da conta: já com o cursor no nome
    if (/[?&]perfil=1/.test(location.hash)) root.querySelector("[data-set-me] [name=name]")?.focus();
  }
  let removePhoto = false;
  root.addEventListener("change", (event) => {
    if (event.target.name === "theme") setTheme(event.target.value);
    if (event.target.name === "photo" && event.target.files?.[0]) {
      removePhoto = false;
      const preview = root.querySelector("[data-me-preview]");
      const img = document.createElement("img");
      img.alt = "Sua foto (prévia)";
      img.src = URL.createObjectURL(event.target.files[0]);
      preview.replaceChildren(img);
      root.querySelector(".set-me__pick span").textContent = "Trocar foto";
    }
  });
  root.addEventListener("click", (event) => {
    if (!event.target.closest("[data-me-remove]")) return;
    removePhoto = true;
    const input = root.querySelector("[data-set-me] [name=photo]");
    if (input) input.value = "";
    const preview = root.querySelector("[data-me-preview]");
    const span = document.createElement("span");
    span.setAttribute("aria-hidden", "true");
    span.textContent = initialsOf(root.querySelector("[data-set-me] [name=name]").value || auth.user?.username);
    preview.replaceChildren(span);
    event.target.closest("[data-me-remove]").hidden = true;
  });
  root.addEventListener("submit", async (event) => {
    const form = event.target.closest("[data-set-me]");
    if (!form) return;
    event.preventDefault();
    const err = form.querySelector(".form-error");
    const name = form.elements.name.value.trim();
    if (!name) { err.textContent = "Digite seu nome."; err.hidden = false; form.elements.name.focus(); return; }
    err.hidden = true;
    const button = form.querySelector("[type=submit]");
    button.disabled = true;
    const mine = state.team.find((m) => m.user_id === state.me?.user_id);
    try {
      const saved = await api.updateMyProfile({ userId: state.me.user_id, name, file: form.elements.photo.files?.[0] || null, removePhoto, oldPath: mine?.avatar_path || null });
      removePhoto = false;
      onProfile(saved);
      toast("Perfil salvo", "success");
      show();
    } catch (error) { err.textContent = error.message; err.hidden = false; }
    finally { button.disabled = false; }
  });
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
