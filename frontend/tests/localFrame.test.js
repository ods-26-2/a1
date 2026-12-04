import assert from "node:assert/strict";
import { it } from "node:test";
import { localFrameFor } from "../js/ui/localFrame.js";
import { LOCAL_VIDEOS } from "../js/config.js";

const videos = { "VER1-esteira": { url: "media/esteira-ver1.mp4", fps: 24, frames: 240 } };

it("acha o quadro da inspeção no vídeo local, no meio do quadro", () => {
  const got = localFrameFor({ source_id: "VER1-esteira", frame_index: 48, bbox: [1, 2, 3, 4] }, videos);
  assert.deepEqual(got, { url: "media/esteira-ver1.mp4", frame: 48, time: 48.5 / 24, bbox: [1, 2, 3, 4] });
});

it("volta ao início quando a sessão toca o vídeo em laço", () => {
  assert.equal(localFrameFor({ source_id: "VER1-esteira", frame_index: 250, bbox: [] }, videos).frame, 10);
  assert.equal(localFrameFor({ source_id: "VER1", frame_index: 1535, bbox: [] }, LOCAL_VIDEOS).frame, 95);
  assert.equal(localFrameFor({ source_id: "file_VER1-i8", frame_index: 3, bbox: [] }, LOCAL_VIDEOS).frame, 3);
  assert.equal(localFrameFor({ source_id: "cam-epi", frame_index: 3, bbox: [] }, LOCAL_VIDEOS), null);
});

it("câmera sem vídeo local ou quadro inválido segue para o S4", () => {
  assert.equal(localFrameFor({ source_id: "cam-linha1", frame_index: 3, bbox: [] }, videos), null);
  assert.equal(localFrameFor({ source_id: "VER1-esteira", frame_index: -1, bbox: [] }, videos), null);
});
