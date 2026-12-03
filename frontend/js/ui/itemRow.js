// Linha clicável de inspeção (fila e histórico): resultado legível primeiro,
// depois defeito, horário e câmera; o código da inspeção fica em segundo plano.
import { getResultPresentation, getStatusPresentation } from "../status.js";
import { formatDateTime } from "./format.js";

function span(doc, className, text) {
  const element = doc.createElement("span");
  element.className = className;
  element.textContent = text;
  return element;
}

export function buildInspectionRow(view, onSelect, doc = document) {
  const result = getResultPresentation(view.analysis.result);
  const decision = view.final_decision ?? view.triage;
  const button = doc.createElement("button");
  button.type = "button";
  button.className = `item-row item-row--${result.tone}`;
  const defect = view.analysis.defect?.name ?? result.heading ?? "Sem defeito conhecido";
  const status = decision ? getStatusPresentation(decision.status).label : null;
  button.append(
    span(doc, "item-row__marker", ""),
    span(doc, "item-row__result", result.label),
    span(doc, "item-row__defect", defect),
    span(doc, "item-row__time", formatDateTime(view.times.captured_at)),
    span(doc, "item-row__meta", `${view.origin.source_id}${status ? ` · ${status}` : ""}`),
    span(doc, "item-row__id", view.inspection_id),
  );
  button.setAttribute?.("aria-label", `${result.label}, ${defect}, ${formatDateTime(view.times.captured_at)}, câmera ${view.origin.source_id}`);
  button.addEventListener("click", () => onSelect(view.inspection_id));
  return button;
}
