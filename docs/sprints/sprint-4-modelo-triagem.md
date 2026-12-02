# Sprint 4 — calibração da triagem com o modelo real do I8

Data: 02/12/2026. Política ativa: `triage-a1-1.2.0` (a anterior, `triage-a1-1.1.0`, está em `shared/policies/triage/archive/`).

## Origem dos números

Modelo do I8 `sprint4-001` (branch `feat/sprint4-modelo-real` do i8, `docs/sprints/sprint-4-modelo-real.md`), aplicado pelo replay do I8 ao vídeo VER1 (236 detecções). Os limiares saem só das caixas de **calibração** do vídeo (T2 com defeito, T3 conforme) e são conferidos nas caixas de **teste** (T4, T5, T6), que o modelo não viu.

Regra: o menor limiar em que nenhuma decisão automática da calibração fica errada, mais 0,02 de margem (`scripts/sprint4/calibrar_triagem.py` no i8).

| Resultado do I8 | Limiar | Efeito |
|---|---|---|
| CONFORMING | 0,726 | confiança ≥ 0,726 vira `APPROVED`; abaixo, `REVIEW` |
| NON_CONFORMING | `null` (não calibrado) | sempre `REVIEW`: recortes da caixa conforme T3, cortados na borda do quadro, saíram como defeito com confiança 0,99 do classificador; não há limiar que reprove sem erro |
| ANOMALY, UNCERTAIN | — | `REVIEW` (sem mudança) |

| Conjunto | Detecções | Decisões automáticas | Decisões automáticas erradas |
|---|---|---|---|
| Calibração (T2, T3) | 87 | 23 (26%) | 0 |
| Teste (T4, T5, T6) | 86 | 25 (29%) | 0 |

## Limitações

- Conjunto pequeno (7 caixas no vídeo); recalibrar com o vídeo de homologação e com o I1 real.
- A reprovação automática depende de uma confiança de "defeito" (não da classe) no evento do I8; até lá, todo NON_CONFORMING passa pela fila de revisão.
