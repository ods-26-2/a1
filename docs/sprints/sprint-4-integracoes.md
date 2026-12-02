# Sprint 4 — integrações do A1 na homologação

Situação conferida em 02/12/2026 no broker da turma (`34.66.235.91:9093`) e no documento
"Teste das aplicações" (Prof. Álvaro, 02/12/2026).

## Feito no A1

| Requisito | O que mudou | Como conferir |
|---|---|---|
| A1 publica a `DEFECT_TAXONOMY` usada pelo I8 | Na partida, o backend publica o descritor versionado (hash conferido) em `ods.artifact.published`, com `message_id` e `published_at` novos. `TAXONOMY_ANNOUNCE=1` (padrão no compose) liga; `TAXONOMY_VERSION` escolhe a versão | Componente `taxonomy` no `/api/v1/health`; a mensagem passa no schema `B5/artifactPublishedEvent` da B1 |
| S5 na camada 3 do A1 | O adaptador S5 (já existente) ganhou transporte Kafka: publica `ods.s5.metrics.query` e grava a `ods.s5.metrics.reply` correlacionada. `S5_ENABLED=1` liga | `POST /api/v1/metrics/s5/queries` e `GET /api/v1/metrics/s5/queries/{id}`; componente `s5` no health. Em 02/12 o S5 real respondeu a uma consulta EVENT do A1 em 1,0 s, reply válida no validador do A1 |
| Tempo da peça até a decisão na tela | A tela consulta a API a cada 1 s (antes 5 s) | Script de validação mede captura → decisão de triagem |
| `S4_ENABLED` | Passa a chegar ao contêiner pelo compose (antes não era repassado) | — |

O worker Kafka do S4 foi parametrizado por tópicos e reaproveitado pelo S5; o comportamento do S4 não mudou.

## Bloqueios externos (dependem de outras equipes)

| Item | Situação em 02/12/2026 | Quem | Pedido |
|---|---|---|---|
| Evidência S4 (clipe por reprovação, relatório de causa com evidência) | `ods.s4.capture.command`, `ods.s4.capture.reply` e `ods.s4.clip` existem no broker com **0 mensagens**: o S4 não está rodando na nuvem | MOD-2 | Subir o S4 na nuvem; o A1 liga com `S4_ENABLED=1` (adaptador pronto desde a atividade 19) |
| Player do clipe na tela | Depende do S4 publicar `ods.s4.clip` | MOD-2 (B6) | Player do B6 abrir a URL do clipe |
| Séries do S5 para o A1 | O S5 responde, mas a série vem vazia: ele agrega eventos do S2, e as peças do I8 não passam pelo S2 | MOD-2 | Definir o `event_type` das peças e de onde o S5 lê (ex.: `ods.i8.piece_analysis`) |
| Pan-tilt P7 | Não há nenhum tópico `ods.p7.*` no broker | SIS-2 | Publicar o P7 no Kafka (`ods.p7.move.command`/`reply`/`state`); o A1 tem o adaptador e o fake |
| Triagem automática | A política `triage-a1-1.1.0` manda tudo para `REVIEW` (limiares não calibrados) | VER-1 | Calibrar com o modelo real do I8 (atividade 16); depende das imagens reais |
| Tempo de transporte | Jetson → broker (us-central1) → A1 (São Paulo) leva ~2,1–2,6 s | VER-1 / TRA-1 | Medir de novo com o vídeo de teste; avaliar A1 na mesma região do broker |
