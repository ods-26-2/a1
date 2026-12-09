import { inspectionSearchOptions } from "./data/inspectionSearch.js";
import { buildInspectionRow } from "./ui/itemRow.js";

export function readHistoryFilters(form) {
  const values = new FormData(form);
  const filters = { limit: 20, offset: 0 };
  for (const key of ["captured_from", "captured_to", "result", "source_id", "defect_class", "sort"]) {
    const value = (values.get(key) ?? "").trim();
    if (value) filters[key] = key.startsWith("captured_") ? `${value}Z` : value;
  }
  return inspectionSearchOptions(filters);
}

export function setupInspectionHistory(dataSource, selectInspection, root = document) {
  const form = root.querySelector("#history-filters");
  const summary = root.querySelector("#history-summary");
  const items = root.querySelector("#history-items");
  const previous = root.querySelector("#history-previous");
  const next = root.querySelector("#history-next");
  let applied = { limit: 20, offset: 0 }, token = 0;

  async function load(filters) {
    const current = ++token;
    previous.disabled = next.disabled = true;
    items.replaceChildren();
    summary.textContent = "Consultando histórico…";
    try {
      const page = await dataSource.searchInspections(filters);
      if (current !== token) return;
      applied = filters;
      summary.textContent = page.total ? `${page.total} ${page.total === 1 ? "inspeção" : "inspeções"} · mostrando ${page.items.length ? page.offset + 1 : 0} a ${page.offset + page.items.length}${dataSource.mode === "FAKE" ? " · demonstração, nada é gravado" : ""}.` : "Nenhuma inspeção encontrada com estes filtros. Amplie o período ou limpe os filtros.";
      for (const view of page.items) items.append(buildInspectionRow(view, selectInspection, root));
      previous.disabled = page.offset === 0;
      next.disabled = page.offset + page.limit >= page.total;
    } catch (error) {
      if (current !== token) return;
      summary.textContent = `Histórico não disponível: ${error.message}`;
    }
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    try {
      load(readHistoryFilters(form));
    } catch (error) { ++token; items.replaceChildren(); previous.disabled = next.disabled = true; summary.textContent = error.message; }
  });
  form.addEventListener("reset", () => load({ limit: 20, offset: 0 }));
  form.addEventListener("change", (event) => { if (event.target?.name === "sort") form.requestSubmit(); });
  previous.addEventListener("click", () => load({ ...applied, offset: Math.max(0, applied.offset - applied.limit) }));
  next.addEventListener("click", () => load({ ...applied, offset: applied.offset + applied.limit }));
  return load(applied);
}
