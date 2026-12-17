/* Demandas num lugar só (proposta de melhorias, ponto 1).
   Quadro, Lista, Calendário (posts) e Anúncios são visões da mesma seção, com o
   seletor Minhas | Todas em cima. Cada visão continua no seu endereço:
     Quadro      #/gestao?modo=quadro   (Minhas = filtro "Só as minhas" do quadro)
     Lista       #/gestao?modo=lista    (Minhas = #/demandas, a lista do que está comigo)
     Calendário  #/conteudos            (Minhas = ?assignee=<eu>)
     Anúncios    #/anuncios             (sem Minhas/Todas)
   A escolha fica lembrada neste aparelho. */

const KEY = "dg-demandas-quem";
const ROUTES = ["gestao", "demandas", "conteudos", "anuncios"];

export function setupDemandasNav({ state, board }) {
  let quem = (() => { try { return localStorage.getItem(KEY) === "minhas" ? "minhas" : "todas"; } catch { return "todas"; } })();
  const save = () => { try { localStorage.setItem(KEY, quem); } catch { /* só não lembra */ } };
  const me = () => state.me?.user_id || "";
  const parse = () => { const [path, query = ""] = location.hash.replace(/^#\/?/, "").split("?"); return { route: path, params: new URLSearchParams(query) }; };
  const tabOf = (route, params) => (route === "anuncios" ? "anuncios" : route === "conteudos" ? "calendario" : route === "demandas" ? "lista" : params.get("modo") === "lista" ? "lista" : "quadro");

  function hrefFor(tab, who = quem) {
    if (tab === "quadro") return "#/gestao?modo=quadro";
    if (tab === "lista") return who === "minhas" ? "#/demandas" : "#/gestao?modo=lista";
    if (tab === "calendario") return who === "minhas" && me() ? `#/conteudos?assignee=${encodeURIComponent(me())}` : "#/conteudos";
    return "#/anuncios";
  }

  function sync() {
    const { route, params } = parse();
    if (!ROUTES.includes(route)) return;
    const tab = tabOf(route, params);
    // O endereço aberto diz de quem é o que está na tela
    if (route === "demandas") quem = "minhas";
    else if (route === "conteudos") quem = params.get("assignee") && params.get("assignee") === me() ? "minhas" : "todas";
    else if (route === "gestao") quem = board.isMine() ? "minhas" : "todas";
    if (route !== "anuncios") save();
    document.querySelectorAll("[data-dnav]").forEach((nav) => {
      nav.querySelector(".dnav__who").hidden = tab === "anuncios";
      nav.querySelectorAll("[data-dnav-quem]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.dnavQuem === quem)));
      nav.querySelectorAll("[data-ptab]").forEach((a) => {
        a.setAttribute("href", hrefFor(a.dataset.ptab));
        if (a.dataset.ptab === tab) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
      });
    });
  }

  document.addEventListener("click", (event) => {
    const who = event.target.closest?.("[data-dnav-quem]");
    if (who) {
      quem = who.dataset.dnavQuem;
      save();
      const { route, params } = parse();
      const tab = tabOf(route, params);
      if (tab === "quadro" || (tab === "lista" && route === "gestao" && quem === "todas")) { board.setMine(quem === "minhas"); sync(); return; }
      if (tab === "lista" && route === "demandas" && quem === "todas") board.setMine(false);
      location.hash = hrefFor(tab);
      return;
    }
    const link = event.target.closest?.("[data-dnav] [data-ptab]");
    // Ir para o Quadro ou a Lista de todos leva o "Minhas/Todas" junto
    if (link && (link.dataset.ptab === "quadro" || (link.dataset.ptab === "lista" && quem === "todas"))) board.setMine(quem === "minhas");
  });
  document.addEventListener("dg:board-person", sync);

  return { sync, hrefFor };
}
