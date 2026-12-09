# Sprint 4 — calibração da triagem com o modelo real do I8

## Recalibração de 08/12/2026: `triage-a1-1.3.0` (ativa)

A partir do I8 com o gatilho de centro (i8#15 e #17), o I8 só analisa cada caixa uma vez, no quadro mais centralizado (faixa de ±10% no centro, sem tocar a borda). Os erros que travavam a 1.2.0 vinham de caixas cortadas na borda, que o I8 não analisa mais. Os limiares passam a ser calibrados nesse domínio.

| Resultado do I8 | Limiar | De onde vem |
|---|---|---|
| CONFORMING | 0,60 | O pior erro conhecido (um defeito dado como conforme) teve 0,579, fora da faixa central (±20%), mais 0,02 de margem. Os conformes reais vão de 0,705 (T3) a 0,96 no vídeo e de 0,748 a 0,897 nas 24 caixas de teste |
| NON_CONFORMING | 0,98 | Nenhum conforme saiu como defeito na faixa central. Os defeitos reais vão de 0,994 a 1,0 no vídeo e de 0,989 a 1,0 nas 34 caixas de teste |
| ANOMALY, UNCERTAIN | — | `REVIEW` (sem mudança) |

| Conjunto | Detecções | Decisões automáticas erradas |
|---|---|---|
| Vídeo VER1, faixa central (±10%) | 33 | 0 |
| Caixas nunca vistas (`reports/sprint4-001/test.jsonl` no i8) | 59 | 0 (1 UNCERTAIN vai para revisão) |
| Replay do P6 ao vivo (2 voltas, 12 caixas) | 12 | 0; T3 (0,705) passa a ser aprovada |

Limitações: conjunto ainda pequeno; fora da faixa central, conformes cortados saem como defeito com 0,995 a 0,997, então o gatilho de centro do I8 é condição desta política. A 1.2.0 está em `shared/policies/triage/archive/`.

## Calibração de 02/12/2026: `triage-a1-1.2.0` (arquivada)

Data: 02/12/2026. A anterior, `triage-a1-1.1.0`, também está em `shared/policies/triage/archive/`.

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
