/* ==========================================================================
   Prévia da mídia de referência (imagem ou vídeo)
   --------------------------------------------------------------------------
   Usada pelo calendário do cliente e pelo painel da agência.
   - Imagem: mostrada inteira e proporcional (sem cortar nem esticar).
   - Vídeo de plataforma suportada: player OFICIAL de incorporação
       YouTube (youtube-nocookie.com), Vimeo, TikTok e Google Drive.
     YouTube aparece como capa + play e só carrega o player ao tocar (mais leve).
     Vídeo do Drive: capa + play na página; ao tocar abre o player do Drive grande, em tela
     cheia (openViewer) — em caixa estreita o player do Drive fica torto no celular.
     Drive e Vimeo usam o formato do post para o quadro (Reels em pé, Post 4:5).
   - Post ou reel público do Instagram: página oficial de incorporação
       (instagram.com/p/<código>/embed), sem scripts do Instagram no site.
   - Arquivo de vídeo (.mp4, .webm, .ogg, .m4v, .mov): player do navegador,
     sem tocar sozinho.
   - Qualquer outro link (Facebook, perfil do Instagram, páginas, links encurtados...)
     NÃO é incorporado: aparece um aviso amigável e o link para abrir.
   Se a imagem ou o arquivo de vídeo falhar ao carregar, a prévia vira o mesmo
   aviso (wireMediaFallbacks). Players incorporados não avisam quando falham
   (ex.: vídeo privado), por isso o link original fica sempre visível.
   A política de conteúdo (CSP) das páginas libera só esses players.
   ========================================================================== */

import { esc } from "../lib/dom.js?v=c75fe1aa83";
import { icon } from "../lib/icons.js?v=c75fe1aa83";

const VIDEO_FILE = /\.(mp4|webm|ogv|ogg|m4v|mov)$/i;
const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;
const host = (url) => url.hostname.replace(/^(www|m|mobile)\./, "");

/** Plataformas que não oferecem player incorporável sem scripts de terceiros */
const LINK_ONLY = {
  "facebook.com": "Facebook", "fb.watch": "Facebook",
  "vm.tiktok.com": "TikTok", "vt.tiktok.com": "TikTok", "linkedin.com": "LinkedIn",
  "x.com": "X (Twitter)", "twitter.com": "X (Twitter)", "pinterest.com": "Pinterest",
  "canva.com": "Canva", "dropbox.com": "Dropbox", "wa.me": "WhatsApp"
};

/** Quadro do player quando a plataforma não diz a proporção (Drive, Vimeo): segue o formato do post.
    Reels/Stories em pé (9:16); Post/Carrossel 4:5; o resto deitado (16:9). */
const FORMAT_RATIO = { reels: "vertical", stories: "vertical", post: "portrait", carrossel: "portrait" };
export const ratioForFormat = (format) => FORMAT_RATIO[format] || null;

function youtube(url) {
  const h = host(url);
  let id = null; let vertical = false;
  if (h === "youtu.be") id = url.pathname.split("/")[1];
  else if (h === "youtube.com" || h === "music.youtube.com" || h === "youtube-nocookie.com") {
    const [, first, second] = url.pathname.split("/");
    if (first === "watch") id = url.searchParams.get("v");
    else if (["shorts", "embed", "live", "v"].includes(first)) { id = second; vertical = first === "shorts"; }
  } else return null;
  if (!id || !YOUTUBE_ID.test(id)) return { type: "link", provider: "YouTube", reason: "Este link do YouTube não aponta para um vídeo." };
  return { type: "embed", provider: "YouTube", ratio: vertical ? "vertical" : "wide", src: `https://www.youtube-nocookie.com/embed/${id}?rel=0`, poster: `https://i.ytimg.com/vi/${id}/hqdefault.jpg` };
}

function vimeo(url) {
  const h = host(url);
  if (h !== "vimeo.com" && h !== "player.vimeo.com") return null;
  const parts = url.pathname.split("/").filter(Boolean);
  const index = parts.findIndex((p) => /^\d{5,12}$/.test(p));
  if (index < 0) return { type: "link", provider: "Vimeo", reason: "Este link do Vimeo não aponta para um vídeo." };
  const id = parts[index];
  // Vídeo não listado: vimeo.com/<id>/<hash> ou ?h=<hash>
  const hash = url.searchParams.get("h") || (h === "vimeo.com" && /^[0-9a-f]{6,20}$/i.test(parts[index + 1] || "") ? parts[index + 1] : "");
  return { type: "embed", provider: "Vimeo", ratio: "wide", src: `https://player.vimeo.com/video/${id}${hash ? `?h=${encodeURIComponent(hash)}` : ""}` };
}

function tiktok(url) {
  if (host(url) !== "tiktok.com") return null;
  const match = url.pathname.match(/\/video\/(\d{8,25})/);
  if (!match) return { type: "link", provider: "TikTok", reason: "Para mostrar aqui, use o link completo do vídeo (tiktok.com/@perfil/video/...)." };
  return { type: "embed", provider: "TikTok", ratio: "vertical", src: `https://www.tiktok.com/player/v1/${match[1]}` };
}

/** Post ou reel: instagram.com/p/<código>, /reel/<código>, /tv/<código> (com ou sem o @perfil antes) */
function instagram(url) {
  if (host(url) !== "instagram.com") return null;
  const parts = url.pathname.split("/").filter(Boolean);
  const index = parts.findIndex((p) => ["p", "reel", "reels", "tv"].includes(p));
  const code = index >= 0 ? parts[index + 1] : null;
  if (!code || !/^[A-Za-z0-9_-]{5,40}$/.test(code)) {
    return { type: "link", provider: "Instagram", reason: "Para mostrar aqui, use o link de um post ou reel (instagram.com/p/... ou instagram.com/reel/...). Perfis e stories só abrem no Instagram." };
  }
  return { type: "embed", provider: "Instagram", ratio: "instagram", src: `https://www.instagram.com/p/${code}/embed/`, hint: "Só aparece se o post for público." };
}

function drive(url) {
  if (url.hostname !== "drive.google.com") return null;
  const id = url.pathname.match(/\/file\/d\/([A-Za-z0-9_-]{10,})/)?.[1] || url.searchParams.get("id");
  if (!id || !/^[A-Za-z0-9_-]{10,}$/.test(id)) return { type: "link", provider: "Google Drive", reason: "Para mostrar aqui, use o link de um arquivo (não de uma pasta)." };
  return { type: "embed", provider: "Google Drive", ratio: "wide", src: `https://drive.google.com/file/d/${id}/preview`, poster: `https://drive.google.com/thumbnail?id=${id}&sz=w1000`, hint: "Se a prévia pedir login, compartilhe o arquivo como \"qualquer pessoa com o link\"." };
}

/**
 * Decide como mostrar um link de mídia.
 * @param {string} rawUrl
 * @param {"image"|"video"} kind  o que a agência marcou no cadastro
 * @returns {{type: "image"|"video"|"embed"|"link"|"invalid", src?: string, provider?: string, ratio?: string, reason?: string, hint?: string, original?: string}}
 */
export function describeMedia(rawUrl, kind = "image", format = "") {
  let url;
  try { url = new URL(String(rawUrl || "").trim()); } catch { return { type: "invalid", reason: "O link da referência está incompleto ou com erro." }; }
  if (!["https:", "http:"].includes(url.protocol)) return { type: "invalid", reason: "O link da referência não é um endereço da web." };
  const original = url.href;

  const known = youtube(url) || vimeo(url) || tiktok(url) || instagram(url) || drive(url);
  if (known) {
    // Drive e Vimeo não dizem se o vídeo é em pé: usa o formato do post (Reels → 9:16)
    const ratio = ["Google Drive", "Vimeo"].includes(known.provider) && ratioForFormat(format) ? ratioForFormat(format) : known.ratio;
    return { ...known, ratio, original };
  }

  const linkOnly = LINK_ONLY[host(url)] || LINK_ONLY[url.hostname];
  if (linkOnly) return { type: "link", provider: linkOnly, original, reason: `O ${linkOnly} não permite mostrar este conteúdo dentro do portal.` };

  if (VIDEO_FILE.test(url.pathname)) return { type: "video", src: original, original };
  if (kind === "video") return { type: "link", original, reason: "Este link de vídeo não pode ser mostrado aqui. Links aceitos: YouTube, Vimeo, TikTok, Google Drive, post ou reel do Instagram, ou arquivo de vídeo (.mp4, .webm)." };
  return { type: "image", src: original, original };
}

/**
 * Capa para miniaturas (listas, carrossel, agenda): a própria imagem, a capa
 * oficial do vídeo (YouTube; Google Drive quando o arquivo é público) ou o
 * primeiro quadro de um arquivo de vídeo. Vimeo, TikTok e Instagram não dão
 * capa sem scripts ou serviços de terceiros: aí fica só o ícone.
 * @returns {{kind: "image"|"video", src: string} | null}
 */
export function mediaCover(rawUrl, kind = "image") {
  if (!rawUrl) return null;
  const media = describeMedia(rawUrl, kind);
  if (media.type === "image") return { kind: "image", src: media.src };
  if (media.poster) return { kind: "image", src: media.poster };
  if (media.type === "video") return { kind: "video", src: `${media.src.split("#")[0]}#t=0.5` };
  return null;
}

/**
 * Para quem não tem capa em imagem (Instagram e Vimeo): o player oficial,
 * usado como "capa viva" no carrossel. Carregar só quando for aparecer.
 * @returns {{src: string, provider: string} | null}
 */
export function embedCover(rawUrl, kind = "image") {
  if (!rawUrl) return null;
  const media = describeMedia(rawUrl, kind);
  return media.type === "embed" && !media.poster && ["Instagram", "Vimeo"].includes(media.provider) ? { src: media.src, provider: media.provider } : null;
}

/** Capa viva (post do Instagram / player do Vimeo) para cards: carrega só quando aparece na tela, sem cliques */
export function embedCoverHtml(rawUrl, kind = "image", title = "") {
  const live = embedCover(rawUrl, kind);
  if (!live) return "";
  return `<span class="embed-cover embed-cover--${esc(live.provider.toLowerCase())}" aria-hidden="true"><iframe src="${esc(live.src)}" title="${esc(`${live.provider}: ${title}`)}" loading="lazy" tabindex="-1" referrerpolicy="strict-origin-when-cross-origin" sandbox="allow-scripts allow-same-origin"></iframe></span>`;
}

/** HTML da capa (imagem ou primeiro quadro do vídeo, sem som e sem controles) */
export function coverHtml(cover, attrs = "") {
  if (!cover) return "";
  return cover.kind === "video"
    ? `<video src="${esc(cover.src)}" muted playsinline preload="metadata" tabindex="-1" aria-hidden="true" ${attrs}></video>`
    : `<img src="${esc(cover.src)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" ${attrs}>`;
}

const openLink = (href, label = "Abrir referência original") =>
  `<a class="media__open" href="${esc(href)}" target="_blank" rel="noopener noreferrer">${icon("arrowRight")}${esc(label)}</a>`;

/** Aviso amigável (também usado quando a mídia falha ao carregar) */
export function mediaFallback({ original, reason, title = "Não foi possível mostrar a prévia aqui" }) {
  return `
    <div class="media-fallback" role="note">
      <span class="media-fallback__icon">${icon("image")}</span>
      <p class="media-fallback__title">${esc(title)}</p>
      ${reason ? `<p class="media-fallback__text">${esc(reason)}</p>` : ""}
      ${original ? openLink(original) : ""}
    </div>`;
}

/**
 * HTML da prévia.
 * @param {{url: string, kind?: "image"|"video", title?: string}} media
 */
export function renderMedia({ url, kind = "image", title = "", format = "", poster = "" }) {
  const media = describeMedia(url, kind, format);
  const label = title ? `Referência de ${title}` : "Mídia de referência";
  if (media.type === "image") {
    return `
      <figure class="media media--image" data-media-box data-original="${esc(media.original)}">
        <img src="${esc(media.src)}" alt="${esc(label)}" loading="lazy" decoding="async" referrerpolicy="no-referrer" data-media>
        <figcaption class="media__foot">${openLink(media.original, "Abrir imagem original")}</figcaption>
      </figure>`;
  }
  if (media.type === "video") {
    return `
      <figure class="media media--video" data-media-box data-original="${esc(media.original)}">
        <video src="${esc(media.src.includes("#") ? media.src : `${media.src}#t=0.1`)}" controls playsinline preload="metadata"${poster ? ` poster="${esc(poster)}"` : ""} aria-label="${esc(label)}" data-media></video>
        <figcaption class="media__foot">${openLink(media.original, "Abrir vídeo original")}</figcaption>
      </figure>`;
  }
  if (media.type === "embed" && media.provider === "Google Drive" && kind === "video") {
    // O player do Drive, em caixa estreita (celular), desenha o vídeo deslocado e os controles por cima.
    // Na página vai só a capa; ao tocar, o player abre grande, em tela cheia, onde ele funciona direito.
    return `
      <figure class="media media--embed media--${media.ratio}" data-provider="Google Drive">
        <div class="media__frame">
          <button class="media__facade media__facade--drive" type="button" data-viewer-src="${esc(media.src)}" data-viewer-ratio="${esc(media.ratio)}" data-viewer-title="${esc(title || "Vídeo")}" data-viewer-original="${esc(media.original)}" aria-label="Assistir ${esc(title || "o vídeo")}">
            <img src="${esc(media.poster)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" data-facade-img>
            <span class="media__play media__play--round" aria-hidden="true"><svg viewBox="0 0 24 24" width="24" height="24"><path d="M8 5.5v13l10.5-6.5z" fill="currentColor"/></svg></span>
            <span class="media__tap">Toque para assistir</span>
          </button>
        </div>
        <figcaption class="media__foot">
          ${media.hint ? `<span class="media__hint">${esc(media.hint)}</span>` : ""}
          ${openLink(media.original, "Abrir no Google Drive")}
        </figcaption>
      </figure>`;
  }
  if (media.type === "embed" && media.provider === "YouTube") {
    // Capa + play: o player do YouTube (pesado) só carrega quando a pessoa toca
    const play = `${media.src}${media.src.includes("?") ? "&" : "?"}autoplay=1&playsinline=1`;
    return `
      <figure class="media media--embed media--${media.ratio}" data-provider="YouTube">
        <div class="media__frame">
          <button class="media__facade" type="button" data-embed-src="${esc(play)}" data-embed-title="${esc(`Vídeo do YouTube: ${title || "referência"}`)}" aria-label="Assistir ${esc(title || "o vídeo")}">
            <img src="${esc(media.poster)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">
            <span class="media__play" aria-hidden="true"><svg viewBox="0 0 24 24" width="24" height="24"><path d="M8 5.5v13l10.5-6.5z" fill="currentColor"/></svg></span>
          </button>
        </div>
        <figcaption class="media__foot">${openLink(media.original, "Abrir no YouTube")}</figcaption>
      </figure>`;
  }
  if (media.type === "embed") {
    return `
      <figure class="media media--embed media--${media.ratio}" data-provider="${esc(media.provider)}">
        <div class="media__frame">
          <iframe src="${esc(media.src)}" title="${esc(`${media.provider === "Instagram" ? "Post do Instagram" : `Vídeo do ${media.provider}`}: ${title || "referência"}`)}" loading="lazy"
            allow="encrypted-media; picture-in-picture; fullscreen" allowfullscreen
            referrerpolicy="strict-origin-when-cross-origin"
            sandbox="allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox"></iframe>
        </div>
        <figcaption class="media__foot">
          ${media.hint ? `<span class="media__hint">${esc(media.hint)}</span>` : ""}
          ${openLink(media.original, `Abrir no ${media.provider}`)}
        </figcaption>
      </figure>`;
  }
  return mediaFallback({ original: media.original, reason: media.reason, title: media.provider ? `Prévia indisponível para links do ${media.provider}` : undefined });
}

/** Player grande, em tela cheia (Drive): fundo escuro, vídeo no formato do post, fechar e abrir no Drive */
function openViewer({ viewerSrc, viewerRatio = "vertical", viewerTitle = "Vídeo", viewerOriginal = "" }) {
  const dialog = document.createElement("dialog");
  dialog.className = `media-viewer media-viewer--${viewerRatio}`;
  dialog.setAttribute("aria-label", viewerTitle);
  dialog.innerHTML = `
    <div class="media-viewer__bar">
      <p class="media-viewer__title">${esc(viewerTitle)}</p>
      <button class="media-viewer__close" type="button" aria-label="Fechar o vídeo">${icon("close")}</button>
    </div>
    <div class="media-viewer__stage">
      <div class="media-viewer__frame">
        <iframe src="${esc(viewerSrc)}" title="${esc(`Vídeo do Google Drive: ${viewerTitle}`)}" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen
          referrerpolicy="strict-origin-when-cross-origin" sandbox="allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox"></iframe>
      </div>
    </div>
    ${viewerOriginal ? `<a class="media-viewer__open" href="${esc(viewerOriginal)}" target="_blank" rel="noopener noreferrer">${icon("arrowRight")}Abrir no Google Drive</a>` : ""}`;
  const close = () => { dialog.close(); };
  dialog.addEventListener("close", () => { dialog.remove(); document.documentElement.classList.remove("has-viewer"); });
  dialog.querySelector(".media-viewer__close").addEventListener("click", close);
  dialog.addEventListener("click", (e) => { if (e.target === dialog || e.target.classList.contains("media-viewer__stage")) close(); });
  document.body.append(dialog);
  document.documentElement.classList.add("has-viewer");
  dialog.showModal();
  dialog.querySelector(".media-viewer__close").focus();
}

/** Imagem ou arquivo de vídeo que não carregou vira o aviso com o link.
    Também troca a capa do YouTube pelo player quando a pessoa toca no play. */
export function wireMediaFallbacks(root) {
  root.addEventListener("click", (event) => {
    // A mesma página pode ligar isto em mais de um nível (ex.: aprovação): trata o clique uma vez só
    if (event.defaultPrevented) return;
    const viewer = event.target.closest?.("[data-viewer-src]");
    if (viewer) { event.preventDefault(); openViewer(viewer.dataset); return; }
    const facade = event.target.closest?.("[data-embed-src]");
    if (!facade) return;
    event.preventDefault();
    const frame = document.createElement("iframe");
    frame.src = facade.dataset.embedSrc;
    frame.title = facade.dataset.embedTitle || "Vídeo";
    frame.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen";
    frame.allowFullscreen = true;
    frame.referrerPolicy = "strict-origin-when-cross-origin";
    frame.setAttribute("sandbox", "allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox");
    facade.replaceWith(frame);
    frame.focus();
  });
  root.addEventListener("error", (event) => {
    const element = event.target;
    if (element instanceof HTMLElement && element.matches("[data-facade-img]")) { element.remove(); return; }
    if (!(element instanceof HTMLElement) || !element.matches("[data-media]")) return;
    const box = element.closest("[data-media-box]");
    if (!box) return;
    box.outerHTML = mediaFallback({
      original: box.dataset.original,
      reason: element.tagName === "VIDEO"
        ? "O vídeo não carregou. O link pode estar fora do ar, ser privado ou usar um formato que este navegador não reproduz."
        : "A imagem não carregou. O link pode estar fora do ar, ser privado ou não apontar direto para uma imagem."
    });
  }, true);
}
