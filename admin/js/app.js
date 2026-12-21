/**
 * app.js
 * Controller for admin/index.html — the dashboard.
 *
 * Recent Tests: category tabs + search (categoryTabs.js), tests grouped
 * by FOLDER (the draft's `topic` field — already part of the export
 * schema), an "Edit info" dialog per test (title, category, folder,
 * time limit, pass marks — the editor itself has no fields for these),
 * and a Select mode to edit info for / delete many tests at once.
 */
import { listDrafts, saveDraft, deleteDraft, loadDraft, getLastOpenedDraftId, getSettings, saveSettings } from "./storage.js?v=3";
import { el, generateId, showToast, formatUpdatedAt, confirmDialog } from "./components.js?v=3";
import { getBankEntry } from "./questionBank.js?v=4";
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

  selectModeBtn: document.getElementById("selectModeBtn"),
  bulkActionBar: document.getElementById("bulkActionBar"),
  bulkActionCount: document.getElementById("bulkActionCount"),
  bulkSelectAllBtn: document.getElementById("bulkSelectAllBtn"),
  bulkEditInfoBtn: document.getElementById("bulkEditInfoBtn"),
  bulkPublishBtn: document.getElementById("bulkPublishBtn"),
  bulkDeleteBtn: document.getElementById("bulkDeleteBtn"),
  bulkCancelSelectBtn: document.getElementById("bulkCancelSelectBtn"),

  settingsModal: document.getElementById("settingsModal"),
  autoSaveToggle: document.getElementById("autoSaveToggle"),
  closeSettingsBtn: document.getElementById("closeSettingsBtn"),
  preferencesBtn: document.getElementById("preferencesBtn"),
};

const TAB_STORAGE_KEY = "nmt_admin_recent_tab";
const NO_FOLDER = "";
let activeTab = loadSavedTab(TAB_STORAGE_KEY);
let selectMode = false;
const selectedIds = new Set();
/** ids currently shown (after tab + search), for "Select all shown". */
let shownIds = [];

function init() {
  stampYear();
  initThemeToggle(els.darkModeToggle);
  renderRecentTests();
  bindEvents();
  hidePageLoader();
}

/* =========================================================
   DATA HELPERS
   ========================================================= */
/** Index entries enriched with folder + sections from each full draft. */
function loadEntries() {
  const index = listDrafts();
  return Object.values(index)
    .sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt))
    .map((entry) => {
      const draft = loadDraft(entry.id);
      const sections = draft && Array.isArray(draft.sections)
        ? draft.sections.filter((s) => Array.isArray(s.groups) && s.groups.length > 0).map((s) => s.title || "Untitled section").join(" + ")
        : "";
      const folder = draft && typeof draft.topic === "string" ? draft.topic.trim() : NO_FOLDER;
      return { ...entry, folder, sections };
    });
}

function isEmptyEntry(entry) {
  return !entry.questionCount;
}

/** Sum of marks of every question in a draft (questions are bank references). */
function totalMarksOf(draft) {
  let total = 0;
  (draft.sections || []).forEach((s) => (s.groups || []).forEach((g) => (g.questions || []).forEach((q) => {
    const entry = getBankEntry(q.id);
    total += entry && typeof entry.marks === "number" ? entry.marks : 1;
  })));
  return total;
}

function allFolderNames() {
  const names = new Set();
  Object.keys(listDrafts()).forEach((id) => {
    const d = loadDraft(id);
    const t = d && typeof d.topic === "string" ? d.topic.trim() : "";
    if (t) names.add(t);
  });
  return [...names].sort((a, b) => a.localeCompare(b));
}

function allCategoryNames() {
  const names = new Set(["JFT Basic", "SSW Warehouse", "SSW Nursing Care", "SSW Food Service"]);
  Object.values(listDrafts()).forEach((e) => { if ((e.category || "").trim()) names.add(e.category.trim()); });
  return [...names].sort((a, b) => a.localeCompare(b));
}

/* =========================================================
   CLEAN UP
   ========================================================= */
function renderCleanupButton(entries) {
  const empties = entries.filter(isEmptyEntry);
  els.cleanupEmptyBtn.hidden = empties.length === 0 || selectMode;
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

/* =========================================================
   LIST
   ========================================================= */
function renderRecentTests() {
  const entries = loadEntries();

  els.recentTestsList.innerHTML = "";
  renderCleanupButton(entries);
  // Drop selections for tests that no longer exist.
  [...selectedIds].forEach((id) => { if (!entries.some((e) => e.id === id)) selectedIds.delete(id); });
  renderSelectBar();

  if (entries.length === 0) {
    els.recentCategoryTabs.hidden = true;
    shownIds = [];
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
    (!term || `${e.title || ""} ${e.category || ""} ${e.folder || ""}`.toLowerCase().includes(term))
  );
  shownIds = visible.map((e) => e.id);

  if (visible.length === 0) {
    els.recentTestsList.appendChild(el("p", { class: "list-empty-note", text: term ? `No tests match "${els.recentSearchInput.value.trim()}".` : "No tests in this category." }));
    return;
  }

  // No folders used among these tests: plain list, exactly as before.
  if (!visible.some((e) => e.folder)) {
    visible.forEach((entry) => els.recentTestsList.appendChild(buildRow(entry, false)));
    return;
  }

  // Group by folder (alphabetical), "No folder" last. Searching opens every folder.
  const byFolder = new Map();
  visible.forEach((e) => {
    const key = e.folder || NO_FOLDER;
    if (!byFolder.has(key)) byFolder.set(key, []);
    byFolder.get(key).push(e);
  });
  const folderNames = [...byFolder.keys()].filter((k) => k !== NO_FOLDER).sort((a, b) => a.localeCompare(b));
  if (byFolder.has(NO_FOLDER)) folderNames.push(NO_FOLDER);

  folderNames.forEach((name) => {
    const items = byFolder.get(name);
    const details = el("details", { class: `folder-group${name === NO_FOLDER ? " folder-group-none" : ""}` });
    details.open = !!term || !isFolderClosed(name);
    details.addEventListener("toggle", () => { if (!term) setFolderClosed(name, !details.open); });
    details.appendChild(el("summary", {}, [
      el("span", { class: "folder-icon", text: name === NO_FOLDER ? "📄" : "📁" }),
      el("span", { text: name === NO_FOLDER ? "No folder" : name }),
      el("span", { class: "folder-count", text: String(items.length) }),
    ]));
    const body = el("div", { class: "folder-group-body" });
    items.forEach((entry) => body.appendChild(buildRow(entry, true)));
    details.appendChild(body);
    els.recentTestsList.appendChild(details);
  });
}

/* Folder open/closed state is remembered (best effort). */
const CLOSED_FOLDERS_KEY = "nmt_admin_closed_folders";
function readClosedFolders() {
  try { return new Set(JSON.parse(localStorage.getItem(CLOSED_FOLDERS_KEY) || "[]")); } catch { return new Set(); }
}
function isFolderClosed(name) { return readClosedFolders().has(name); }
function setFolderClosed(name, closed) {
  const set = readClosedFolders();
  if (closed) set.add(name); else set.delete(name);
  try { localStorage.setItem(CLOSED_FOLDERS_KEY, JSON.stringify([...set])); } catch { /* ignore */ }
}

function buildRow(entry, insideFolder) {
  const selected = selectedIds.has(entry.id);
  const row = el("div", {
    class: `recent-test-row${isEmptyEntry(entry) ? " is-empty" : ""}${selected ? " is-selected" : ""}`,
    onclick: () => (selectMode ? toggleSelected(entry.id) : openDraft(entry.id)),
  });

  if (selectMode) {
    const check = el("input", { type: "checkbox", class: "recent-test-check", checked: selected ? "" : null, "aria-label": `Select ${entry.title || "Untitled Test"}` });
    check.addEventListener("click", (e) => { e.stopPropagation(); toggleSelected(entry.id); });
    row.appendChild(check);
  }

  row.appendChild(el("div", { class: "recent-test-info" }, [
    el("p", { class: "recent-test-title", text: entry.title || "Untitled Test" }),
    el("p", { class: "recent-test-meta" }, [
      categoryBadge(entry.category),
      `${entry.questionCount} question${entry.questionCount === 1 ? "" : "s"} · Updated ${formatUpdatedAt(entry.updatedAt)}`,
      // Inside a folder group the folder is already the heading.
      !insideFolder && entry.folder ? el("span", { class: "recent-test-folder", text: `· 📁 ${entry.folder}` }) : null,
    ]),
    entry.sections ? el("p", { class: "recent-test-sections", text: `Sections: ${entry.sections}` }) : null,
  ]));

  if (!selectMode) {
    row.appendChild(el("div", { class: "recent-test-actions" }, [
      el("button", { type: "button", class: "btn btn-secondary", text: "Open", onclick: (e) => { e.stopPropagation(); openDraft(entry.id); } }),
      el("button", { type: "button", class: "btn btn-ghost", text: "Edit info", onclick: (e) => { e.stopPropagation(); openInfoDialog([entry.id]); } }),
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
    ]));
  }
  return row;
}

/* =========================================================
   SELECT MODE
   ========================================================= */
function setSelectMode(on) {
  selectMode = on;
  if (!on) selectedIds.clear();
  els.selectModeBtn.hidden = on;
  renderRecentTests();
}

function toggleSelected(id) {
  if (selectedIds.has(id)) selectedIds.delete(id); else selectedIds.add(id);
  renderRecentTests();
}

function renderSelectBar() {
  els.bulkActionBar.hidden = !selectMode;
  const n = selectedIds.size;
  els.bulkActionCount.textContent = `${n} selected`;
  els.bulkEditInfoBtn.disabled = n === 0;
  els.bulkPublishBtn.disabled = n === 0;
  els.bulkDeleteBtn.disabled = n === 0;
}

async function deleteSelected() {
  const ids = [...selectedIds];
  if (ids.length === 0) return;
  const index = listDrafts();
  const names = ids.slice(0, 5).map((id) => `"${(index[id] && index[id].title) || "Untitled Test"}"`).join(", ") + (ids.length > 5 ? ", …" : "");
  const confirmed = await confirmDialog(`Delete ${ids.length} test${ids.length === 1 ? "" : "s"}? (${names}) This cannot be undone.`);
  if (!confirmed) return;
  ids.forEach((id) => deleteDraft(id));
  selectedIds.clear();
  renderRecentTests();
  showToast(`Deleted ${ids.length} test${ids.length === 1 ? "" : "s"}`);
}

/* =========================================================
   EDIT INFO DIALOG (one test, or many at once)
   ========================================================= */
function datalist(id, values) {
  return el("datalist", { id }, values.map((v) => el("option", { value: v })));
}

function field(label, control, wide = false) {
  return el("label", { class: `info-field${wide ? " info-field-wide" : ""}` }, [el("span", { text: label }), control]);
}

function openInfoDialog(ids) {
  const drafts = ids.map((id) => loadDraft(id)).filter(Boolean);
  if (drafts.length === 0) return;
  const single = drafts.length === 1;
  const d0 = drafts[0];
  const keep = single ? "" : "Keep as is";

  const titleInput = el("input", { type: "text", class: "text-input", maxlength: "200", value: single ? d0.title || "" : "" });
  const categoryInput = el("input", { type: "text", class: "text-input", maxlength: "100", list: "infoCategoryOptions", value: single ? d0.categoryName || "" : "", placeholder: keep || "e.g. SSW Warehouse" });
  const folderInput = el("input", { type: "text", class: "text-input", maxlength: "100", list: "infoFolderOptions", value: single ? d0.topic || "" : "", placeholder: keep || "No folder" });
  const durationInput = el("input", { type: "number", class: "text-input", min: "1", step: "1", inputmode: "numeric", value: single && typeof d0.duration === "number" ? String(d0.duration) : "", placeholder: keep });
  const passInput = el("input", { type: "number", class: "text-input", min: "1", step: "1", inputmode: "numeric", value: single && typeof d0.passMarks === "number" ? String(d0.passMarks) : "", placeholder: keep || "needed to publish" });
  const noLimit = el("input", { type: "checkbox", checked: single && d0.noTimeLimit ? "" : null });
  const clearFolder = el("input", { type: "checkbox" });
  const styleSelect = el("select", { class: "text-input" }, [
    single ? null : el("option", { value: "__keep", text: "Keep as is" }),
    el("option", { value: "", text: "Auto (SSW category → Skills)" }),
    el("option", { value: "jft", text: "JFT style (10–250 points)" }),
    el("option", { value: "skills", text: "Skills style (percentage %)" }),
  ]);
  styleSelect.value = single ? (d0.resultStyle || "") : "__keep";
  const errorsList = el("ul", { class: "info-errors", hidden: "" });

  const totals = drafts.map(totalMarksOf);
  const marksHint = single
    ? `Total marks in this test: ${totals[0]}`
    : `Total marks: ${Math.min(...totals) === Math.max(...totals) ? totals[0] : `${Math.min(...totals)}–${Math.max(...totals)}`}`;

  const form = el("div", { class: "info-form" }, [
    single ? field("Title", titleInput, true) : null,
    field("Category", categoryInput),
    field("Folder", folderInput),
    field("Time limit (min)", durationInput),
    field("Pass marks", passInput),
    field("Result page style", styleSelect, true),
    single
      ? el("label", { class: "info-check info-field-wide" }, [noLimit, el("span", { text: "No time limit" })])
      : el("label", { class: "info-check info-field-wide" }, [clearFolder, el("span", { text: "Remove these tests from their folder" })]),
    el("p", { class: "info-hint info-field-wide", text: marksHint + (single ? "" : " · Empty boxes keep each test's current value.") }),
  ]);

  const dialog = el("dialog", { class: "modal modal-info" });
  const close = () => { dialog.close(); dialog.remove(); };
  const save = () => {
    const errors = [];
    const num = (input, label) => {
      const raw = input.value.trim();
      if (input.validity && input.validity.badInput) { errors.push(`${label} must be a positive number.`); return undefined; }
      if (raw === "") return undefined;
      const v = Number(raw);
      if (!isFinite(v) || v <= 0) { errors.push(`${label} must be a positive number.`); return undefined; }
      return Math.round(v);
    };
    const duration = num(durationInput, "Time limit");
    const passMarks = num(passInput, "Pass marks");
    if (single && !titleInput.value.trim()) errors.push("Type a title.");
    if (errors.length > 0) {
      errorsList.innerHTML = "";
      errors.forEach((e) => errorsList.appendChild(el("li", { text: e })));
      errorsList.hidden = false;
      return;
    }
    drafts.forEach((d) => {
      if (single) {
        d.title = titleInput.value.trim();
        d.categoryName = categoryInput.value.trim();
        d.topic = folderInput.value.trim();
        d.noTimeLimit = noLimit.checked;
        if (duration !== undefined) d.duration = duration;
        d.passMarks = passMarks !== undefined ? passMarks : null;
        d.resultStyle = styleSelect.value;
      } else {
        if (categoryInput.value.trim()) d.categoryName = categoryInput.value.trim();
        if (clearFolder.checked) d.topic = "";
        else if (folderInput.value.trim()) d.topic = folderInput.value.trim();
        if (duration !== undefined) d.duration = duration;
        if (passMarks !== undefined) d.passMarks = passMarks;
        if (styleSelect.value !== "__keep") d.resultStyle = styleSelect.value;
      }
      saveDraft(d);
    });
    close();
    if (!single) { selectedIds.clear(); }
    renderRecentTests();
    showToast(single ? "Saved" : `Updated ${drafts.length} tests`, "success");
  };

  dialog.appendChild(el("div", { class: "modal-body" }, [
    el("h2", { text: single ? "Edit test info" : `Edit info — ${drafts.length} tests` }),
    form,
    datalist("infoFolderOptions", allFolderNames()),
    datalist("infoCategoryOptions", allCategoryNames()),
    errorsList,
    el("div", { class: "modal-actions" }, [
      el("button", { type: "button", class: "btn btn-secondary", text: "Cancel", onclick: close }),
      el("button", { type: "button", class: "btn btn-primary", text: "Save", onclick: save }),
    ]),
  ]));
  dialog.addEventListener("cancel", (e) => { e.preventDefault(); close(); });
  document.body.appendChild(dialog);
  dialog.showModal();
  (single ? titleInput : categoryInput).focus();
}

/* =========================================================
   BULK PUBLISH (same steps as the editor's "Publish" button)
   ========================================================= */
/**
 * Checks every selected draft with the editor's own validateDraft(),
 * shows which can be published and why the others can't, then publishes
 * the valid ones one by one through publish.js (the same
 * publishDraftToSupabase the editor uses — republishing a draft updates
 * its existing Supabase row, never duplicates). Supabase/auth code is
 * loaded only when this runs, so the dashboard itself stays local-only.
 */
async function bulkPublish() {
  const drafts = [...selectedIds].map((id) => loadDraft(id)).filter(Boolean);
  if (drafts.length === 0) return;

  const { validateDraft } = await import("./validator.js?v=8");
  const checked = drafts.map((d) => ({ draft: d, errors: validateDraft(d).map((e) => e.message) }));
  const ok = checked.filter((c) => c.errors.length === 0);
  const bad = checked.filter((c) => c.errors.length > 0);

  const listItems = [
    ...ok.map((c) => el("li", { class: "ok", text: c.draft.title || "Untitled Test" })),
    ...bad.map((c) => el("li", { class: "bad" }, [
      el("span", { text: c.draft.title || "Untitled Test" }),
      el("span", { class: "publish-why", text: [...new Set(c.errors)].slice(0, 3).join(" · ") + (new Set(c.errors).size > 3 ? " …" : "") }),
    ])),
  ];
  const progress = el("p", { class: "publish-progress", hidden: "" });
  const dialog = el("dialog", { class: "modal modal-info" });
  const close = () => { dialog.close(); dialog.remove(); };
  const cancelBtn = el("button", { type: "button", class: "btn btn-secondary", text: ok.length ? "Cancel" : "Close", onclick: close });
  const goBtn = el("button", { type: "button", class: "btn btn-primary", text: `Publish ${ok.length}`, disabled: ok.length === 0 ? "" : null });

  dialog.appendChild(el("div", { class: "modal-body" }, [
    el("h2", { text: `Publish ${drafts.length} test${drafts.length === 1 ? "" : "s"}` }),
    el("p", { class: "info-hint", text: ok.length
      ? `${ok.length} ready.${bad.length ? ` ${bad.length} can't be published yet — fix them with Edit info or in the editor.` : ""} Tests already published are updated, and students see the new version right away.`
      : "None of these can be published yet — fix the problems below with Edit info or in the editor." }),
    el("ul", { class: "publish-list" }, listItems),
    progress,
    el("div", { class: "modal-actions" }, [cancelBtn, goBtn]),
  ]));
  dialog.addEventListener("cancel", (e) => { e.preventDefault(); if (!goBtn.dataset.busy) close(); });
  document.body.appendChild(dialog);
  dialog.showModal();

  goBtn.addEventListener("click", async () => {
    // Same sign-in / admin checks as the editor.
    let auth;
    try {
      auth = await import("../../js/auth.js?v=5");
    } catch (err) {
      showToast(`Couldn't load sign-in: ${err.message || err}`, "error");
      return;
    }
    const session = await auth.getSession();
    if (!session) {
      close();
      const wantsSignIn = await confirmDialog("Publishing requires signing in with your admin Google account. Sign in now?", { confirmLabel: "Sign in with Google" });
      if (wantsSignIn) await auth.signInWithGoogle(window.location.pathname + window.location.search);
      return;
    }
    const [profile, admin] = await Promise.all([auth.getProfile(), auth.isAdmin()]);
    if (!admin) {
      showToast(`Signed in as ${profile?.email || "unknown"}, but that account isn't an admin.`, "error");
      return;
    }

    const { publishDraftToSupabase } = await import("./publish.js?v=6");
    goBtn.dataset.busy = "1";
    goBtn.disabled = true;
    cancelBtn.disabled = true;
    progress.hidden = false;
    const failed = [];
    for (let i = 0; i < ok.length; i++) {
      const d = ok[i].draft;
      progress.textContent = `Publishing ${i + 1} of ${ok.length}: ${d.title || "Untitled Test"}…`;
      try {
        await publishDraftToSupabase(d, "published", profile.id);
      } catch (err) {
        console.error("Publish failed", d.id, err);
        failed.push(`${d.title || "Untitled Test"}: ${err.message || err}`);
      }
    }
    const done = ok.length - failed.length;
    progress.textContent = failed.length
      ? `Published ${done} of ${ok.length}. Failed: ${failed.join(" · ")}`
      : `✓ Published ${done} test${done === 1 ? "" : "s"}. They're on the Mock Tests page now.`;
    delete goBtn.dataset.busy;
    cancelBtn.disabled = false;
    cancelBtn.textContent = "Close";
    goBtn.hidden = true;
    showToast(failed.length ? `Published ${done}, ${failed.length} failed` : `Published ${done} test${done === 1 ? "" : "s"}`, failed.length ? "error" : "success");
    if (!failed.length) { selectedIds.clear(); renderRecentTests(); }
  });
}

/* =========================================================
   OTHER
   ========================================================= */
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

  els.selectModeBtn.addEventListener("click", () => setSelectMode(true));
  els.bulkCancelSelectBtn.addEventListener("click", () => setSelectMode(false));
  els.bulkSelectAllBtn.addEventListener("click", () => {
    const allShownSelected = shownIds.length > 0 && shownIds.every((id) => selectedIds.has(id));
    shownIds.forEach((id) => (allShownSelected ? selectedIds.delete(id) : selectedIds.add(id)));
    renderRecentTests();
  });
  els.bulkEditInfoBtn.addEventListener("click", () => openInfoDialog([...selectedIds]));
  els.bulkDeleteBtn.addEventListener("click", deleteSelected);
  els.bulkPublishBtn.addEventListener("click", bulkPublish);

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
