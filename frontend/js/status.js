// Vocabulário de apresentação. Converte códigos da API A1 em rótulos e
// classes visuais; não decide triagem.
const TRIAGE_PRESENTATION = Object.freeze({
  APPROVED: Object.freeze({
    label: "Aprovada",
    icon: "✓",
    className: "status-banner--approved",
  }),
  REJECTED: Object.freeze({
    label: "Reprovada",
    icon: "×",
    className: "status-banner--rejected",
  }),
  REVIEW: Object.freeze({
    label: "Em revisão",
    icon: "?",
    className: "status-banner--review",
  }),
});

const RESULT_PRESENTATION = Object.freeze({
  CONFORMING: Object.freeze({
    label: "Conforme",
    tone: "ok",
    className: "result-badge--conforming",
    heading: "Sem defeito",
    description: "A caixa se parece com as caixas boas usadas como referência.",
  }),
  NON_CONFORMING: Object.freeze({
    label: "Não conforme",
    tone: "bad",
    className: "result-badge--non-conforming",
    heading: null,
    description: null,
  }),
  ANOMALY: Object.freeze({
    label: "Anomalia",
    tone: "doubt",
    className: "result-badge--anomaly",
    heading: "Diferente do normal",
    description:
      "O I8 viu algo fora do normal que não corresponde a nenhum defeito cadastrado. Confira a caixa.",
  }),
  UNCERTAIN: Object.freeze({
    label: "Incerto",
    tone: "doubt",
    className: "result-badge--uncertain",
    heading: "Sem certeza",
    description: "O I8 não teve certeza suficiente para decidir. Confira a caixa.",
  }),
});

const SEVERITY_LABELS = Object.freeze({
  LOW: "Gravidade baixa",
  MEDIUM: "Gravidade média",
  HIGH: "Gravidade alta",
});

const STATUS_CLASSES = Object.values(TRIAGE_PRESENTATION).map(({ className }) => className);
const RESULT_CLASSES = Object.values(RESULT_PRESENTATION).map(({ className }) => className);

function lookup(table, code, label) {
  const presentation = table[code];
  if (!presentation) {
    throw new Error(`${label} sem apresentação: ${code}`);
  }
  return presentation;
}

export function getStatusPresentation(status) {
  return lookup(TRIAGE_PRESENTATION, status, "Estado de triagem");
}

export function getResultPresentation(result) {
  return lookup(RESULT_PRESENTATION, result, "Resultado I8");
}

export function getSeverityLabel(severity) {
  return SEVERITY_LABELS[severity] ?? severity;
}

export function renderStatus(status, elements) {
  const presentation = getStatusPresentation(status);

  elements.banner.classList.remove(...STATUS_CLASSES);
  elements.banner.classList.add(presentation.className);
  elements.text.textContent = presentation.label;
  elements.icon.textContent = presentation.icon;
  elements.banner.setAttribute("aria-label", `Resultado da triagem: ${presentation.label}`);
}

export function renderResultBadge(result, element) {
  const presentation = getResultPresentation(result);

  element.classList.remove(...RESULT_CLASSES);
  element.classList.add(presentation.className);
  element.textContent = presentation.label;
  element.title = result;
}
