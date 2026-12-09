// Imagem da caixa tirada da cópia do vídeo da câmera que o A1 serve (frontend/media/),
// no quadro da inspeção e com a caixa marcada. É a reserva do clipe do S4: entra quando
// a inspeção não tem mídia do S4 ou ela não abre.
import { LOCAL_VIDEOS } from "../config.js";

// Instante do quadro no vídeo local, ou null se a câmera não tem vídeo local.
// O meio do quadro evita cair no anterior por arredondamento do navegador; o módulo
// cobre sessões que tocam o vídeo em laço (frame_index além do último quadro).
export function localFrameFor(origin, videos = LOCAL_VIDEOS) {
  // O P4 em modo arquivo chama a câmera de file_<vídeo> (ou P4_FILE_SOURCE_ID): o nome varia com o arquivo.
  const name = origin?.source_id ?? "";
  const video = videos[name] ?? (/ver1|esteira/i.test(name) ? videos.VER1 : undefined);
  if (!video || !Number.isInteger(origin.frame_index) || origin.frame_index < 0) return null;
  const frame = origin.frame_index % video.frames;
  return { url: video.url, frame, time: (frame + 0.5) / video.fps, bbox: origin.bbox };
}

let player = null;
let pending = 0;

function loadedPlayer(url) {
  if (!player) {
    player = document.createElement("video");
    player.muted = true;
    player.playsInline = true;
    player.preload = "auto";
  }
  const src = new URL(url, document.baseURI).href;
  // readyState 2: com só os metadados, o "seeked" chega antes do quadro e o canvas recebe o quadro 0
  if (player.src === src && player.readyState >= 2) return Promise.resolve(player);
  return new Promise((resolve, reject) => {
    player.onloadeddata = () => resolve(player);
    player.onerror = () => reject(new Error("vídeo local indisponível"));
    player.src = src;
  });
}

function seek(video, time) {
  return new Promise((resolve, reject) => {
    video.onseeked = () => {
      // o quadro buscado só está pronto para o canvas depois de decodificado
      // (buscar o mesmo quadro de novo não gera callback: o prazo curto cobre esse caso)
      if (!video.requestVideoFrameCallback) return resolve(video);
      video.requestVideoFrameCallback(() => resolve(video));
      setTimeout(() => resolve(video), 400);
    };
    video.onerror = () => reject(new Error("falha ao buscar o quadro"));
    video.currentTime = time;
  });
}

// Esconde o quadro local e descarta um desenho ainda em andamento (a tela passou para o S4).
export function hideLocalFrame(elements) {
  pending++;
  if (elements.canvas) elements.canvas.hidden = true;
}

// Desenha o quadro com a caixa no canvas. Devolve false quando a câmera não tem vídeo local.
export function renderLocalFrame(origin, inspectionId, elements) {
  const target = localFrameFor(origin);
  if (!target || !elements.canvas) {
    if (elements.canvas) elements.canvas.hidden = true;
    return false;
  }
  const token = ++pending;
  // Para o clipe anterior e solta os avisos de erro dele: um erro atrasado não pode redesenhar outra caixa.
  elements.image.hidden = true;
  elements.image.onerror = null;
  if (elements.video) {
    elements.video.hidden = true;
    elements.video.onerror = null;
    elements.video.ontimeupdate = null;
    elements.video.removeAttribute("src");
  }
  elements.stateTag.textContent = "Vídeo da esteira";
  elements.frame.dataset.evidenceState = "LOCAL";
  elements.detail.textContent = `Quadro ${target.frame} do vídeo da câmera ${origin.source_id}, com a caixa marcada (cópia do vídeo no A1, reserva do clipe do S4).`;
  elements.clip.textContent = "—";
  elements.expires.textContent = "—";

  loadedPlayer(target.url)
    .then((video) => seek(video, target.time))
    .then((video) => {
      if (token !== pending) return; // o operador já abriu outra caixa
      const canvas = elements.canvas;
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(video, 0, 0);
      const [x1, y1, x2, y2] = target.bbox;
      ctx.lineWidth = Math.max(3, Math.round(canvas.width / 320));
      ctx.strokeStyle = "#ffcc00";
      ctx.strokeRect(x1, y1, x2 - x1, y2 - y1);
      canvas.setAttribute("aria-label", `Quadro ${target.frame} com a caixa da inspeção ${inspectionId}`);
      elements.placeholder.hidden = true;
      canvas.hidden = false;
    })
    .catch(() => {
      if (token !== pending) return;
      elements.canvas.hidden = true;
      elements.placeholder.hidden = false;
      elements.placeholderIcon.textContent = "!";
      elements.placeholderTitle.textContent = "Não foi possível abrir o vídeo da esteira";
      elements.frame.dataset.evidenceState = "LOAD_FAILED";
    });
  return true;
}

// Replay da caixa passando: trecho do vídeo local em volta do quadro da inspeção, em laço.
// Devolve false quando a câmera não tem vídeo local.
export function playLocalClip(origin, inspectionId, elements, seconds = 2) {
  const target = localFrameFor(origin);
  if (!target || !elements.video) return false;
  pending++; // descarta um desenho do quadro ainda em andamento
  const start = Math.max(0, target.time - seconds), end = target.time + seconds;
  const video = elements.video;
  elements.canvas.hidden = elements.image.hidden = elements.placeholder.hidden = true;
  video.onerror = null;
  video.ontimeupdate = () => { if (video.currentTime >= end || video.currentTime < start - 0.1) video.currentTime = start; };
  video.src = `${target.url}#t=${start.toFixed(2)}`;
  video.hidden = false;
  video.play?.()?.catch?.(() => {});
  video.setAttribute("aria-label", `Replay da caixa da inspeção ${inspectionId}`);
  elements.frame.dataset.evidenceState = "LOCAL";
  elements.detail.textContent = `Caixa passando na câmera ${origin.source_id}, ${seconds} s antes e depois do quadro ${target.frame} (cópia do vídeo no A1).`;
  return true;
}
