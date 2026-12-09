import { renderEvidence } from "./ui/evidence.js";
import { hideLocalFrame, renderLocalFrame } from "./ui/localFrame.js";
import { clampRatio, formatDateTime, formatPercentage } from "./ui/format.js";
import {
  getResultPresentation,
  getSeverityLabel,
  getStatusPresentation,
  renderResultBadge,
  renderStatus,
} from "./status.js";

export function cacheInspectionElements(root = document) {
  return {
    inspectionId: root.querySelector("#inspection-id"),
    originSource: root.querySelector("#origin-source"),
    capturedAt: root.querySelector("#captured-at"),
    originFrame: root.querySelector("#origin-frame"),
    originBbox: root.querySelector("#origin-bbox"),
    analysisResult: root.querySelector("#analysis-result"),
    classificationName: root.querySelector("#classification-name"),
    classificationId: root.querySelector("#classification-id"),
    classificationDescription: root.querySelector("#classification-description"),
    severity: root.querySelector("#severity"),
    confidenceValue: root.querySelector("#confidence-value"),
    confidenceBar: root.querySelector("#confidence-bar"),
    confidenceFill: root.querySelector("#confidence-fill"),
    similarityValue: root.querySelector("#similarity-value"),
    versionModel: root.querySelector("#version-model"),
    versionTaxonomy: root.querySelector("#version-taxonomy"),
    versionPolicy: root.querySelector("#version-policy"),
    finalClass: root.querySelector("#final-class"),
    status: {
      banner: root.querySelector("#status-banner"),
      text: root.querySelector("#status-text"),
      icon: root.querySelector("#status-icon"),
      origin: root.querySelector("#status-origin"),
      reason: root.querySelector("#status-reason"),
    },
  };
}

function renderAnalysis(analysis, elements) {
  const presentation = getResultPresentation(analysis.result);
  const { defect } = analysis;

  renderResultBadge(analysis.result, elements.analysisResult);
  elements.classificationName.textContent = defect?.name ?? presentation.heading;
  elements.classificationDescription.textContent =
    defect?.description ?? presentation.description;
  elements.classificationId.textContent = defect?.defect_class ?? "nenhuma";
  elements.severity.hidden = !defect;
  elements.severity.textContent = defect ? getSeverityLabel(defect.severity) : "";

  const confidence = clampRatio(analysis.confidence);
  elements.confidenceValue.textContent = formatPercentage(confidence);
  elements.confidenceFill.style.width = `${confidence * 100}%`;
  elements.confidenceBar.setAttribute("aria-valuenow", String(Math.round(confidence * 100)));
  elements.similarityValue.textContent = formatPercentage(analysis.similarity);
}

function renderDecision(view, elements) {
  const decision = view.final_decision ?? view.triage;
  const byOperator = view.final_decision !== null;

  renderStatus(decision.status, elements.status);
  elements.status.origin.textContent = byOperator
    ? `Decisão de ${decision.decided_by}`
    : "Decisão automática da triagem";
  // Decisão automática: sem texto técnico da política; o motivo aparece só quando há decisão do operador.
  elements.status.reason.hidden = !byOperator;
  elements.status.reason.textContent = byOperator
    ? `${decision.reason} (A triagem automática tinha dado: ${getStatusPresentation(view.triage.status).label.toLowerCase()}.)`
    : "";
}

export function renderInspection(view, elements, evidenceElements) {
  const { origin } = view;

  elements.inspectionId.textContent = view.inspection_id;
  elements.originSource.textContent = origin.source_id;
  elements.capturedAt.textContent = formatDateTime(view.times.captured_at);
  elements.originFrame.textContent = `${origin.frame_index} · ${origin.detection_id}`;
  elements.originBbox.textContent = `[${origin.bbox.join(", ")}]`;
  elements.versionModel.textContent = view.versions.model;
  elements.versionTaxonomy.textContent = view.versions.taxonomy;
  elements.versionPolicy.textContent = view.versions.policy;
  elements.finalClass.textContent = `Defeito registrado: ${view.final_decision ? view.final_decision.defect_class ?? "nenhum" : view.analysis.defect?.defect_class ?? "nenhum"}`;

  renderAnalysis(view.analysis, elements);
  renderDecision(view, elements);
  // O clipe do S4 vem primeiro, como pede a arquitetura 6e; o vídeo local da esteira é a reserva
  // quando o S4 não tem a mídia ou ela não abre.
  const local = () => renderLocalFrame(origin, view.inspection_id, evidenceElements);
  if (view.evidence.state === "AVAILABLE" || !local()) {
    hideLocalFrame(evidenceElements);
    renderEvidence(view.evidence, view.inspection_id, evidenceElements, local);
  }
}
