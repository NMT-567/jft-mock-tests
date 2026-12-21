/**
 * app.js
 * Controller for admin/index.html — the dashboard.
 */
import { listDrafts, saveDraft, deleteDraft, loadDraft, getLastOpenedDraftId, getSettings, saveSettings } from "./storage.js?v=3";
import { el, generateId, showToast, formatUpdatedAt, confirmDialog } from "./components.js?v=3";
import { categoryBadge, loadSavedTab, renderCategoryTabs, inTab } from "./categoryTabs.js?v=1";
import { hidePageLoader, initThemeToggle, stampYear } from "../../js/utils.js?v=6";

const els = {
  darkModeToggle: document.getElementById("darkModeToggle"),
  createTestBtn: document.getElementById("createTestBtn"),
  openExistingBtn: document.getElementById("openExistingBtn"),

  recentTestsList: document.getElementById("recentTestsList"),
  recentSearchInput: document.getElementById("recentSearchInput"),
  recentCategoryTabs: document.getElementById("recentCategoryTabs"),
  cleanupEmptyBtn: document.getElementById("cleanupEmptyBtn"),

  settingsModal: document.getElementById("settingsModal"),
  autoSaveToggle: document.getElementById("autoSaveToggle"),
  closeSettingsBtn: document.getElementById("closeSettingsBtn"),
  preferencesBtn: document.getElementById("preferencesBtn"),
};

function init() {
  stampYear();
  initThemeToggle(els.darkModeToggle);
  renderRecentTests();
  bindEvents();
  hidePageLoader();
}

const TAB_STORAGE_KEY = "nmt_admin_recent_tab";
let activeTab = loadSavedTab(TAB_STORAGE_KEY);

/** Section names of a draft ("Theory + Practical"), read from its full record. */
function sectionSummary(id) {
  const draft = loadDraft(id);
  if (!draft || !Array.isArray(draft.sections)) return "";
  return draft.sections
    .filter((s) => Array.isArray(s.groups) && s.groups.length > 0)
    .map((s) => s.title || "Untitled section")
    .join(" + ");
}

function isEmptyEntry(entry) {
  return !entry.questionCount;
}

function renderCleanupButton(entries) {
  const empties = entries.filter(isEmptyEntry);
  els.cleanupEmptyBtn.hidden = empties.length === 0;
  els.cleanupEmptyBtn.textContent = `Clean up empty tests (${empties.length})`;
}

async function cleanupEmptyTests() {
  const empties = Object.values(listDrafts()).filter(isEmptyEntry);
  if (empties.length === 0) return;
  const names = empties.slice(0, 5).map((e) => `"${e.title || "Untitled Test"}"`).join(", ") + (empties.length > 5 ? ", …" : "");
  const confirmed = await confirmDialog(`Delete ${empties.length} empty test${empties.length === 1 ? "" : "s"} with 0 questions? (${names}) This cannot be undone.`);
  if (!confirmed) return;
  empties.forEach((e) => deleteDraft(e.id));
  renderRecentTests();
  showToast(`Deleted ${empties.length} empty test${empties.length === 1 ? "" : "s"}`);
}

function renderRecentTests() {
  const index = listDrafts();
  const entries = Object.values(index).sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));

  els.recentTestsList.innerHTML = "";
  renderCleanupButton(entries);

  if (entries.length === 0) {
    els.recentCategoryTabs.hidden = true;
    els.recentTestsList.appendChild(el("p", { class: "empty-recent", text: "No tests yet — create or import one to get started." }));
    return;
  }

  activeTab = renderCategoryTabs(els.recentCategoryTabs, {
    items: entries,
    getCategory: (e) => e.category,
    active: activeTab,
    storageKey: TAB_STORAGE_KEY,
    onChange: (tab) => { activeTab = tab; renderRecentTests(); },
  });

  const term = els.recentSearchInput.value.trim().toLowerCase();
  const visible = entries.filter((e) =>
    inTab(activeTab, e.category) &&
    (!term || `${e.title || ""} ${e.category || ""}`.toLowerCase().includes(term))
  );

  if (visible.length === 0) {
    els.recentTestsList.appendChild(el("p", { class: "list-empty-note", text: term ? `No tests match "${els.recentSearchInput.value.trim()}".` : "No tests in this category." }));
    return;
  }

  visible.forEach((entry) => {
    const sections = sectionSummary(entry.id);
    const row = el("div", { class: `recent-test-row${isEmptyEntry(entry) ? " is-empty" : ""}`, onclick: () => openDraft(entry.id) }, [
      el("div", { class: "recent-test-info" }, [
        el("p", { class: "recent-test-title", text: entry.title || "Untitled Test" }),
        el("p", { class: "recent-test-meta" }, [
          categoryBadge(entry.category),
          `${entry.questionCount} question${entry.questionCount === 1 ? "" : "s"} · Updated ${formatUpdatedAt(entry.updatedAt)}`,
        ]),
        sections ? el("p", { class: "recent-test-sections", text: `Sections: ${sections}` }) : null,
      ]),
      el("div", { class: "recent-test-actions" }, [
        el("button", {
          type: "button",
          class: "btn btn-secondary",
          text: "Open",
          onclick: (e) => {
            e.stopPropagation();
            openDraft(entry.id);
          },
        }),
        el("button", {
          type: "button",
          class: "btn btn-ghost",
          text: "Delete",
          onclick: async (e) => {
            e.stopPropagation();
            const confirmed = await confirmDialog(`Delete "${entry.title || "Untitled Test"}"? This cannot be undone.`);
            if (confirmed) {
              deleteDraft(entry.id);
              renderRecentTests();
              showToast("Deleted");
            }
          },
        }),
      ]),
    ]);
    els.recentTestsList.appendChild(row);
  });
}

function openDraft(id) {
  window.location.href = `editor.html?id=${encodeURIComponent(id)}`;
}

function createNewTest() {
  const draft = {
    id: generateId("test"),
    title: "",
    categoryName: "",
    topic: "",
    description: "",
    language: "en",
    duration: 60,
    noTimeLimit: false,
    passMarks: null,
    active: true,
    premium: false,
    status: "draft",
    createdAt: new Date().toISOString(),
    sections: [],
  };
  saveDraft(draft);
  openDraft(draft.id);
}

function bindEvents() {
  els.createTestBtn.addEventListener("click", createNewTest);
  els.recentSearchInput.addEventListener("input", renderRecentTests);
  els.cleanupEmptyBtn.addEventListener("click", cleanupEmptyTests);

  els.openExistingBtn.addEventListener("click", () => {
    const lastId = getLastOpenedDraftId();
    const index = listDrafts();
    if (lastId && index[lastId]) {
      openDraft(lastId);
    } else {
      document.getElementById("recentTestsSection")?.scrollIntoView({ behavior: "smooth" });
    }
  });

  els.preferencesBtn.addEventListener("click", () => {
    const settings = getSettings();
    els.autoSaveToggle.classList.toggle("on", settings.autoSaveEnabled !== false);
    els.settingsModal.showModal();
  });
  els.closeSettingsBtn.addEventListener("click", () => els.settingsModal.close());
  els.autoSaveToggle.addEventListener("click", () => {
    const settings = getSettings();
    settings.autoSaveEnabled = settings.autoSaveEnabled === false;
    saveSettings(settings);
    els.autoSaveToggle.classList.toggle("on", settings.autoSaveEnabled !== false);
  });
}

init();
