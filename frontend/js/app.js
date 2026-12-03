import { HEALTH_INTERVAL_MS, INSPECTION_POLL_MS, resolveApiConfig } from "./config.js";
import { API_ERROR_KINDS } from "./data/apiError.js";
import { createInspectionDataSource } from "./data/inspectionDataSource.js";
import { cacheInspectionElements, renderInspection } from "./inspection.js";
import { getStatusPresentation } from "./status.js";
import { cacheConnectivityElements, renderConnectivity } from "./ui/connectivity.js";
import { cacheEvidenceElements } from "./ui/evidence.js";
import { formatTime } from "./ui/format.js";
import { cacheViewStateElements, setViewState } from "./ui/viewState.js";
import { setupInspectionHistory } from "./history.js";
import { setupReports } from "./reports.js";
import { setupSectionNavigation } from "./ui/sectionNavigation.js";
import { buildInspectionRow } from "./ui/itemRow.js";

const ERROR_TITLES = Object.freeze({
  [API_ERROR_KINDS.NETWORK]: "API A1 inacessível",
  [API_ERROR_KINDS.TIMEOUT]: "API A1 sem resposta",
  [API_ERROR_KINDS.HTTP]: "Erro da API A1",
  [API_ERROR_KINDS.CONTRACT]: "Resposta da API A1 fora do contrato",
});

const inspectionElements = cacheInspectionElements();
const evidenceElements = cacheEvidenceElements();
const connectivityElements = cacheConnectivityElements();
const viewStateElements = cacheViewStateElements();
const operatorInput = document.querySelector("#operator-id");
const confirmButton = document.querySelector("#confirm-result");
const reviewButton = document.querySelector("#send-review");
const correctButton = document.querySelector("#correct-result");
const reasonInput = document.querySelector("#review-reason");
const statusInput = document.querySelector("#review-status");
const classInput = document.querySelector("#review-class");
const historyList = document.querySelector("#review-history");
const queueItems = document.querySelector("#queue-items");
const queueSummary = document.querySelector("#queue-summary");
const retryButton = document.querySelector("#retry-load");
const actionFeedback = document.querySelector("#action-feedback");
const persistenceTag = document.querySelector("#persistence-tag");
const apiModeTag = document.querySelector("#api-mode-tag");
const demoPanel = document.querySelector("#demo-panel");
const decisionInputs = [...document.querySelectorAll('input[name="decision"]')];
const classField = classInput.closest(".operator-field");
const OPERATOR_KEY = "a1.operator";
const AUTO_NEXT_KEY = "a1.autoNext";
const autoNextInput = document.querySelector("#auto-next");
let queueIds = [];

function restoreAutoNext() { try { autoNextInput.checked = localStorage.getItem(AUTO_NEXT_KEY) !== "0"; } catch {} }
function rememberAutoNext() { try { localStorage.setItem(AUTO_NEXT_KEY, autoNextInput.checked ? "1" : "0"); } catch {} }

// Próxima caixa da fila depois de uma decisão: a que ocupava a mesma posição, senão a primeira.
function pickNextInQueue(reviewedId, previousIds) {
  const candidates = queueIds.filter((id) => id !== reviewedId);
  if (!candidates.length) return null;
  const index = previousIds.indexOf(reviewedId);
  return candidates[index < 0 ? 0 : Math.min(index, candidates.length - 1)];
}

// Lembrar o operador é só conveniência local; sem storage a tela funciona igual.
function rememberOperator() { try { localStorage.setItem(OPERATOR_KEY, operatorInput.value.trim()); } catch {} }
function restoreOperator() { try { operatorInput.value = localStorage.getItem(OPERATOR_KEY) ?? ""; } catch {} }

// O seletor oculto #review-status é a fonte de verdade enviada à API; os botões refletem ele.
function syncDecisionChoice() {
  for (const input of decisionInputs) input.checked = input.value === statusInput.value;
  const approved = statusInput.value === "APPROVED";
  classInput.disabled = approved;
  if (approved) classInput.value = "";
  classField.hidden = approved;
}

let dataSource;
let currentView = null;
let loadToken = 0;
let selectedInspectionId = null;
let queueOffset = 0;
let editing = false;
let reviewBusy = false;
let detailsToken = 0;

async function refreshQueue() {
  try {
    const queue = await dataSource.loadReviewQueue({ limit: 20, offset: queueOffset });
    if (queueOffset && !queue.items.length) { queueOffset = Math.max(0, queueOffset - 20); return refreshQueue(); }
    queueSummary.textContent = queue.total
      ? `${queue.total} ${queue.total === 1 ? "caixa espera" : "caixas esperam"} sua decisão${dataSource.mode === "FAKE" ? " (demonstração)" : ""}.`
      : "Nenhuma caixa esperando revisão.";
    queueItems.replaceChildren();
    queueIds = queue.items.map((view) => view.inspection_id);
    for (const view of queue.items) {
      const button = buildInspectionRow(view, async () => {
        if (reviewBusy) return;
        selectedInspectionId = view.inspection_id;
        editing = false;
        reasonInput.value = "";
        await loadCurrentInspection();
      });
      if (view.inspection_id === currentView?.inspection_id) button.setAttribute("aria-current", "true");
      queueItems.append(button);
    }
    document.querySelector("#queue-previous").disabled = queueOffset === 0;
    document.querySelector("#queue-next").disabled = queueOffset + queue.limit >= queue.total;
  } catch (error) { queueSummary.textContent = `Não foi possível carregar a fila: ${error.message}`; }
}

async function refreshReviewDetails(view) {
  const token = ++detailsToken;
  correctButton.disabled = true;
  try {
    const [options, history] = await Promise.all([
      dataSource.loadReviewOptions(view.inspection_id), dataSource.loadHistory(view.inspection_id),
    ]);
    if (token !== detailsToken || currentView?.inspection_id !== view.inspection_id) return;
    classInput.replaceChildren(new Option("Sem defeito conhecido", ""));
    for (const item of options.classes) classInput.add(new Option(item.name, item.defect_class));
    const final = view.final_decision;
    statusInput.value = (final ?? view.triage).status;
    classInput.value = final ? final.defect_class ?? "" : view.analysis.defect?.defect_class ?? "";
    syncDecisionChoice();
    historyList.replaceChildren();
    for (const entry of history.reviews) {
      const item = document.createElement("li");
      item.textContent = `${formatTime(entry.decided_at)} · ${entry.decided_by}: ${getStatusPresentation(entry.status).label.toLowerCase()}${entry.defect_class ? ` (${entry.defect_class})` : ""}. ${entry.reason}`;
      historyList.append(item);
    }
    if (!history.reviews.length) historyList.textContent = "Ninguém revisou esta caixa ainda.";
    correctButton.disabled = reviewBusy;
  } catch (error) { historyList.textContent = `Não foi possível carregar as revisões: ${error.message}`; }
}

function showLoadError(error) {
  currentView = null;
  setViewState("error", viewStateElements, {
    title: ERROR_TITLES[error.kind] ?? "Falha ao carregar a inspeção",
    message: error.message,
  });
  console.error("Falha ao carregar inspeção:", error);
}

function showInspection(view) {
  currentView = view;
  renderInspection(view, inspectionElements, evidenceElements);
  for (const row of queueItems.children) {
    if (row.lastChild?.textContent === view.inspection_id) row.setAttribute("aria-current", "true");
    else row.removeAttribute("aria-current");
  }
  setViewState("ready", viewStateElements);
  refreshReviewDetails(view);
}

async function refreshHealth() {
  renderConnectivity(await dataSource.checkHealth(), connectivityElements);
}

async function loadCurrentInspection({ silent = false, keepFeedback = false } = {}) {
  if (reviewBusy || (silent && editing)) return;
  const token = ++loadToken;

  if (!silent) {
    setViewState("loading", viewStateElements);
  }

  try {
    const view = selectedInspectionId ? await dataSource.loadInspection(selectedInspectionId) : await dataSource.loadCurrentInspection();
    if (token !== loadToken) {
      return;
    }
    if (view === null) {
      currentView = null;
      setViewState("empty", viewStateElements);
      return;
    }
    const changed =
      !silent || JSON.stringify(view) !== JSON.stringify(currentView);
    if (changed) {
      showInspection(view);
      if (!silent && !keepFeedback) {
        actionFeedback.textContent = "Nenhuma ação registrada.";
        delete actionFeedback.dataset.tone;
      }
    }
  } catch (error) {
    if (token === loadToken) {
      showLoadError(error);
    }
  }
}

async function submitReview(action) {
  if (!currentView || reviewBusy) {
    return;
  }
  if (!operatorInput.value.trim()) {
    actionFeedback.textContent = "Informe seu nome ou matrícula de operador antes de registrar.";
    actionFeedback.dataset.tone = "warning";
    operatorInput.focus();
    return;
  }
  if (action === "CORRECT" && statusInput.value === "REJECTED" && !classInput.value) {
    actionFeedback.textContent = "Escolha o defeito encontrado para reprovar a caixa.";
    actionFeedback.dataset.tone = "warning";
    classInput.focus();
    return;
  }
  if (!reasonInput.value.trim()) {
    actionFeedback.textContent = "Escreva o motivo da decisão antes de registrar.";
    actionFeedback.dataset.tone = "warning";
    reasonInput.focus();
    return;
  }

  reviewBusy = true;
  ++loadToken;
  confirmButton.disabled = true;
  reviewButton.disabled = true;
  correctButton.disabled = true;
  rememberOperator();
  actionFeedback.dataset.tone = "busy";
  actionFeedback.textContent = "Registrando…";
  let nextId = null;
  let reviewedId = null;

  try {
    const receipt = await dataSource.submitReview(currentView.inspection_id, {
      action,
      operator: operatorInput.value,
      reason: reasonInput.value,
      ...(action === "CORRECT" ? { status: statusInput.value, defect_class: classInput.value || null } : {}),
    });
    showInspection(receipt.inspection);
    editing = false;
    reasonInput.value = "";
    const label = getStatusPresentation(receipt.inspection.final_decision.status).label;
    const time = formatTime(receipt.recorded_at);
    actionFeedback.dataset.tone = "done";
    actionFeedback.textContent = receipt.persisted
      ? `Caixa ${label.toLowerCase()}. Decisão gravada às ${time}.`
      : `Caixa ${label.toLowerCase()} na API fake às ${time}. Nada foi gravado (demonstração).`;
    try {
      showInspection(await dataSource.loadInspection(receipt.inspection.inspection_id));
    } catch (error) { actionFeedback.textContent += ` Gravação recebida; falha ao reler: ${error.message}`; }
    reviewedId = receipt.inspection.inspection_id;
    const previousIds = queueIds;
    await refreshQueue();
    if (autoNextInput.checked) nextId = pickNextInQueue(reviewedId, previousIds);
  } catch (error) {
    actionFeedback.dataset.tone = "warning";
    actionFeedback.textContent = `A decisão não foi registrada: ${error.message}`;
  } finally {
    reviewBusy = false;
    confirmButton.disabled = !currentView;
    reviewButton.disabled = !currentView;
    if (currentView) refreshReviewDetails(currentView);
  }
  if (reviewedId && autoNextInput.checked) await openNext(nextId);
}

async function openNext(nextId) {
  if (!nextId) {
    actionFeedback.textContent += " A fila de revisão terminou.";
    return;
  }
  selectedInspectionId = nextId;
  editing = false;
  reasonInput.value = "";
  await loadCurrentInspection({ keepFeedback: true });
  actionFeedback.textContent += " Próxima caixa aberta.";
  const heading = document.querySelector("#inspection-section-title");
  if (heading.getBoundingClientRect().top < 0) {
    const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    heading.scrollIntoView({ block: "start", behavior: smooth ? "smooth" : "auto" });
  }
  heading.focus({ preventScroll: true });
}

function syncDemoQuery(demo) {
  const url = new URL(window.location.href);
  url.searchParams.set("scenario", demo.scenario);
  url.searchParams.set("fault", demo.fault);
  window.history.replaceState(null, "", url);
}

function buildDemoButtons(container, items, isActive, onSelect) {
  const buttons = items.map((item) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = item.label;
    button.dataset.demoId = item.id;
    button.addEventListener("click", () => onSelect(item.id));
    container.append(button);
    return button;
  });

  return () =>
    buttons.forEach((button) =>
      button.setAttribute("aria-pressed", String(isActive(button.dataset.demoId))),
    );
}

function setupDemoPanel(demo) {
  demoPanel.hidden = false;
  let refreshScenarioButtons;
  let refreshFaultButtons;

  const refreshButtons = () => {
    refreshScenarioButtons();
    refreshFaultButtons();
    syncDemoQuery(demo);
  };

  refreshScenarioButtons = buildDemoButtons(
    document.querySelector("#demo-scenarios"),
    demo.scenarios,
    (id) => id === demo.scenario,
    (id) => {
      selectedInspectionId = null;
      editing = false;
      demo.selectScenario(id);
      refreshButtons();
      loadCurrentInspection();
    },
  );
  refreshFaultButtons = buildDemoButtons(
    document.querySelector("#demo-faults"),
    demo.faults,
    (id) => id === demo.fault,
    (id) => {
      demo.selectFault(id);
      refreshButtons();
      refreshHealth();
      loadCurrentInspection();
    },
  );
  refreshButtons();
}

function bindInteractions() {
  confirmButton.addEventListener("click", () => submitReview("CONFIRM"));
  reviewButton.addEventListener("click", () => submitReview("SEND_TO_REVIEW"));
  correctButton.addEventListener("click", () => submitReview("CORRECT"));
  for (const input of [operatorInput, reasonInput, statusInput, classInput]) input.addEventListener("input", () => { editing = true; });
  statusInput.addEventListener("change", syncDecisionChoice);
  for (const input of decisionInputs) input.addEventListener("change", () => {
    statusInput.value = input.value;
    editing = true;
    syncDecisionChoice();
  });
  document.querySelector("#operator-form").addEventListener("submit", (event) => event.preventDefault());
  document.querySelector("#queue-refresh").addEventListener("click", () => refreshQueue());
  document.querySelector("#queue-previous").addEventListener("click", () => { queueOffset = Math.max(0, queueOffset - 20); refreshQueue(); });
  document.querySelector("#queue-next").addEventListener("click", () => { queueOffset += 20; refreshQueue(); });
  document.querySelector("#show-current").addEventListener("click", () => {
    if (reviewBusy) return;
    selectedInspectionId = null; editing = false; reasonInput.value = ""; loadCurrentInspection();
  });
  retryButton.addEventListener("click", () => {
    refreshHealth();
    loadCurrentInspection();
  });
}

function describeMode() {
  const fake = dataSource.mode === "FAKE";
  apiModeTag.textContent = fake ? "Demonstração" : "Linha ao vivo";
  apiModeTag.classList.toggle("api-mode-tag--fake", fake);
  persistenceTag.textContent = fake ? "Nada é gravado" : "Fica registrada com seu nome";
}

function initializeApp() {
  try {
    dataSource = createInspectionDataSource(resolveApiConfig());
  } catch (error) {
    showLoadError(error);
    return;
  }

  describeMode();
  restoreOperator();
  restoreAutoNext();
  autoNextInput.addEventListener("change", rememberAutoNext);
  setupSectionNavigation();
  bindInteractions();

  if (dataSource.demo) {
    setupDemoPanel(dataSource.demo);
  }

  refreshHealth();
  loadCurrentInspection();
  refreshQueue();
  setupInspectionHistory(dataSource, async (inspectionId) => {
    if (reviewBusy) return;
    selectedInspectionId = inspectionId;
    editing = false;
    reasonInput.value = "";
    await loadCurrentInspection();
  });
  setupReports(dataSource, () => currentView?.inspection_id);
  window.setInterval(refreshHealth, HEALTH_INTERVAL_MS);

  if (dataSource.mode === "REAL") {
    window.setInterval(() => { loadCurrentInspection({ silent: true }); refreshQueue(); }, INSPECTION_POLL_MS);
  }
}

initializeApp();
