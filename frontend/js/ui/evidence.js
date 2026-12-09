// Evidência S4 da inspeção. Sem mídia disponível, mostra placeholder
// explícito; nunca substitui por imagem de outra peça.
import { formatDateTime } from "./format.js";

const EVIDENCE_PRESENTATION = Object.freeze({
  AVAILABLE: Object.freeze({ tag: "Imagem do S4", icon: "", title: "" }),
  PENDING: Object.freeze({ tag: "Aguardando S4", icon: "…", title: "Imagem ainda não chegou" }),
  UNAVAILABLE: Object.freeze({
    tag: "S4 fora do ar",
    icon: "!",
    title: "Imagem indisponível",
  }),
  EXPIRED: Object.freeze({ tag: "Imagem expirada", icon: "⌛", title: "A imagem desta caixa expirou" }),
  LOAD_FAILED: Object.freeze({
    tag: "Falha na imagem",
    icon: "!",
    title: "Não foi possível abrir a imagem",
  }),
});

export function cacheEvidenceElements(root = document) {
  return {
    frame: root.querySelector(".evidence-frame"),
    image: root.querySelector("#evidence-image"),
    video: root.querySelector("#evidence-video"),
    canvas: root.querySelector("#evidence-canvas"),
    placeholder: root.querySelector("#evidence-placeholder"),
    placeholderIcon: root.querySelector("#evidence-placeholder-icon"),
    placeholderTitle: root.querySelector("#evidence-placeholder-title"),
    detail: root.querySelector("#evidence-detail"),
    stateTag: root.querySelector("#evidence-state-tag"),
    clip: root.querySelector("#evidence-clip"),
    expires: root.querySelector("#evidence-expires"),
  };
}

function showPlaceholder(state, elements) {
  const presentation = EVIDENCE_PRESENTATION[state];

  elements.image.hidden = true;
  elements.image.removeAttribute("src");
  if (elements.video) {
    elements.video.hidden = true;
    elements.video.removeAttribute("src");
  }
  elements.placeholder.hidden = false;
  elements.placeholderIcon.textContent = presentation.icon;
  elements.placeholderTitle.textContent = presentation.title;
  elements.stateTag.textContent = presentation.tag;
  elements.frame.dataset.evidenceState = state;
}

// onLoadFailed: reserva quando a mídia do S4 não abre; devolve true se mostrou outra imagem.
export function renderEvidence(evidence, inspectionId, elements, onLoadFailed = () => false) {
  elements.detail.textContent = evidence.detail;
  elements.clip.textContent = evidence.clip_id ?? "—";
  elements.expires.textContent = formatDateTime(evidence.expires_at);

  if (evidence.state !== "AVAILABLE") {
    showPlaceholder(evidence.state, elements);
    return;
  }

  elements.stateTag.textContent = EVIDENCE_PRESENTATION.AVAILABLE.tag;
  elements.frame.dataset.evidenceState = "AVAILABLE";
  elements.placeholder.hidden = true;
  // O S4 entrega MP4 até para snapshot: a mídia servida pelo A1 (/media) ou .mp4 vai no player.
  const isVideo = elements.video && /(\/media$|\.mp4$)/.test(new URL(evidence.url, "http://a1").pathname);
  if (isVideo) {
    elements.image.hidden = true;
    elements.image.removeAttribute("src");
    elements.video.hidden = false;
    elements.video.setAttribute("aria-label", `Clipe do S4 da inspeção ${inspectionId}`);
    elements.video.ontimeupdate = null;
    elements.video.onerror = () => {
      elements.video.onerror = null;
      if (!onLoadFailed()) showPlaceholder("LOAD_FAILED", elements);
    };
    if (elements.video.getAttribute("src") !== evidence.url) elements.video.src = evidence.url;
    return;
  }
  if (elements.video) {
    elements.video.hidden = true;
    elements.video.removeAttribute("src");
  }
  elements.image.hidden = false;
  elements.image.alt = `Imagem da caixa na inspeção ${inspectionId}`;
  elements.image.onerror = () => {
    elements.image.onerror = null;
    showPlaceholder("LOAD_FAILED", elements);
  };
  elements.image.src = evidence.url;
}
