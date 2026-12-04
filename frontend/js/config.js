// Seleção do adaptador da API A1.
//   ?api=fake (padrão)                 -> API fake com fixtures 6c
//   ?api=http://localhost:8000/api/v1  -> API real do backend A1
// <meta name="a1-api-base"> define a API real em uma implantação; o parâmetro
// da URL tem precedência. ?scenario= e ?fault= só valem para a API fake.
export const HEALTH_INTERVAL_MS = 10000;
// 1 s: o atraso da tela entra no tempo "peça no vídeo até a decisão na tela".
export const INSPECTION_POLL_MS = 1000;

// Câmeras com cópia do vídeo servida pelo A1: a imagem da caixa sai do quadro da
// inspeção neste vídeo, em vez do clipe do S4. VER1.mp4 do I8 (dataset/real/VER1),
// o mesmo que o P3 toca na Jetson como VER1-i8.mp4: 1280x720, 24 fps, 240 quadros.
// Com o vídeo entrando pelo P4, o I1 publica a câmera como "VER1".
const ESTEIRA_VER1 = Object.freeze({ url: "media/esteira-ver1.mp4", fps: 24, frames: 240 });
export const LOCAL_VIDEOS = Object.freeze({ "VER1-esteira": ESTEIRA_VER1, VER1: ESTEIRA_VER1 });

export function resolveApiConfig(location = window.location, root = document) {
  const params = new URLSearchParams(location.search);
  const metaBase = root.querySelector('meta[name="a1-api-base"]')?.content?.trim();
  const requested = params.get("api") ?? (metaBase || "fake");

  if (requested === "fake") {
    return {
      mode: "FAKE",
      baseUrl: null,
      scenario: params.get("scenario"),
      fault: params.get("fault"),
    };
  }

  return {
    mode: "REAL",
    baseUrl: new URL(requested, location.href).href,
    scenario: null,
    fault: null,
  };
}
