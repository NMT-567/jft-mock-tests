/**
 * tests.js
 * Controller for admin/tests.html — publish/unpublish/delete of Supabase
 * test rows (spec §9/§10), plus "Preview as User" (spec §8). Publishing
 * itself happens from editor.html (see admin/js/publish.js) — this page
 * only manages status of what's already there and previews it.
 */
import { requireAdminSession } from "./adminAuth.js?v=2";
import { supabase } from "../../js/supabaseClient.js?v=1";
import { listSupabaseTests, setTestStatus, deleteSupabaseTest } from "./publish.js?v=6";
import { hidePageLoader, initThemeToggle, stampYear } from "../../js/utils.js?v=6";
import { showToast, confirmDialog } from "./components.js?v=3";
import { categoryBadge, loadSavedTab, renderCategoryTabs, inTab } from "./categoryTabs.js?v=1";
import { listDrafts, loadDraft, saveDraft } from "./storage.js?v=3";
import { el } from "./components.js?v=3";

const els = {
  mainContent: document.getElementById("mainContent"),
  darkModeToggle: document.getElementById("darkModeToggle"),
  testSearchInput: document.getElementById("testSearchInput"),
  testsTableBody: document.getElementById("testsTableBody"),
  testsEmptyState: document.getElementById("testsEmptyState"),
  testsCategoryTabs: document.getElementById("testsCategoryTabs"),
  testsNoMatch: document.getElementById("testsNoMatch"),
  testsSelectModeBtn: document.getElementById("testsSelectModeBtn"),
  testsBulkBar: document.getElementById("testsBulkBar"),
  testsBulkCount: document.getElementById("testsBulkCount"),
  testsSelectAllBtn: document.getElementById("testsSelectAllBtn"),
  testsBulkFolderBtn: document.getElementById("testsBulkFolderBtn"),
  testsBulkPublishBtn: document.getElementById("testsBulkPublishBtn"),
  testsBulkUnpublishBtn: document.getElementById("testsBulkUnpublishBtn"),
  testsBulkDeleteBtn: document.getElementById("testsBulkDeleteBtn"),
  testsBulkDoneBtn: document.getElementById("testsBulkDoneBtn"),
  testsCheckHeader: document.getElementById("testsCheckHeader"),
  previewAsDialog: document.getElementById("previewAsDialog"),
  previewAsSelect: document.getElementById("previewAsSelect"),
  cancelPreviewAsBtn: document.getElementById("cancelPreviewAsBtn"),
  confirmPreviewAsBtn: document.getElementById("confirmPreviewAsBtn"),
  shareDialog: document.getElementById("shareDialog"),
  shareDialogTestTitle: document.getElementById("shareDialogTestTitle"),
  shareDialogWarning: document.getElementById("shareDialogWarning"),
  shareLinkInput: document.getElementById("shareLinkInput"),
  copyShareLinkBtn: document.getElementById("copyShareLinkBtn"),
  closeShareDialogBtn: document.getElementById("closeShareDialogBtn"),
};

let allTests = [];
let allUsers = [];
let previewAsTestId = null;
const TAB_STORAGE_KEY = "nmt_admin_tests_tab";
let activeTab = loadSavedTab(TAB_STORAGE_KEY);
/** Supabase test id -> local editor draft id (tests.local_draft_id). */
let localDraftIdByTest = new Map();
let selectMode = false;
const selectedIds = new Set();
let shownIds = [];
const CLOSED_FOLDERS_KEY = "nmt_admin_tests_closed_folders";

async function init() {
  stampYear();
  initThemeToggle(els.darkModeToggle);

  const admin = await requireAdminSession(els.mainContent);
  if (!admin) {
    hidePageLoader();
    return;
  }

  bindEvents();
  await loadData();
  hidePageLoader();
}

async function loadData() {
  try {
    const [tests, { data: users }, { data: draftLinks }] = await Promise.all([
      listSupabaseTests(),
      supabase.from("users").select("id, email, display_name").eq("status", "active").order("email"),
      supabase.from("tests").select("id, local_draft_id"),
    ]);
    allTests = tests;
    localDraftIdByTest = new Map((draftLinks || []).map((r) => [r.id, r.local_draft_id]));
    [...selectedIds].forEach((id) => { if (!tests.some((t) => t.id === id)) selectedIds.delete(id); });
    allUsers = users || [];
    render();
  } catch (err) {
    showToast(`Failed to load tests: ${err.message || err}`, "error");
  }
}

function bindEvents() {
  els.testSearchInput.addEventListener("input", render);
  els.testsSelectModeBtn.addEventListener("click", () => setSelectMode(true));
  els.testsBulkDoneBtn.addEventListener("click", () => setSelectMode(false));
  els.testsSelectAllBtn.addEventListener("click", () => {
    const all = shownIds.length > 0 && shownIds.every((id) => selectedIds.has(id));
    shownIds.forEach((id) => (all ? selectedIds.delete(id) : selectedIds.add(id)));
    render();
  });
  els.testsBulkPublishBtn.addEventListener("click", () => bulkStatus("published"));
  els.testsBulkUnpublishBtn.addEventListener("click", () => bulkStatus("archived"));
  els.testsBulkDeleteBtn.addEventListener("click", bulkDelete);
  els.testsBulkFolderBtn.addEventListener("click", openFolderDialog);
  els.cancelPreviewAsBtn.addEventListener("click", () => els.previewAsDialog.close());
  els.previewAsDialog.addEventListener("click", (e) => {
    if (e.target === els.previewAsDialog) els.previewAsDialog.close();
  });
  els.confirmPreviewAsBtn.addEventListener("click", () => {
    const email = els.previewAsSelect.value;
    const url = `../exam.html?testId=${encodeURIComponent(previewAsTestId)}&preview=1${email ? `&previewAs=${encodeURIComponent(email)}` : ""}`;
    window.open(url, "_blank");
    els.previewAsDialog.close();
  });
  els.copyShareLinkBtn.addEventListener("click", copyShareLink);
  els.closeShareDialogBtn.addEventListener("click", () => els.shareDialog.close());
  els.shareDialog.addEventListener("click", (e) => {
    if (e.target === els.shareDialog) els.shareDialog.close();
  });
}

function render() {
  const term = els.testSearchInput.value.trim().toLowerCase();
  activeTab = renderCategoryTabs(els.testsCategoryTabs, {
    items: allTests,
    getCategory: (t) => t.category_name,
    active: activeTab,
    storageKey: TAB_STORAGE_KEY,
    onChange: (tab) => { activeTab = tab; render(); },
  });
  const filtered = allTests.filter((t) =>
    inTab(activeTab, t.category_name) &&
    (!term || `${t.title || ""} ${t.category_name || ""} ${folderOf(t)}`.toLowerCase().includes(term))
  );
  shownIds = filtered.map((t) => t.id);
  renderSelectBar();
  els.testsCheckHeader.hidden = !selectMode;
  els.testsEmptyState.hidden = allTests.length > 0;
  els.testsNoMatch.hidden = allTests.length === 0 || filtered.length > 0;
  els.testsNoMatch.textContent = term ? `No tests match "${els.testSearchInput.value.trim()}".` : "No tests in this category.";
  els.testsTableBody.innerHTML = "";

  // Group by folder (the local draft's `topic`) when any shown test has one.
  const useFolders = filtered.some((t) => folderOf(t));
  if (!useFolders) {
    filtered.forEach((test) => els.testsTableBody.appendChild(buildTestRow(test)));
    return;
  }
  const byFolder = new Map();
  filtered.forEach((t) => {
    const f = folderOf(t);
    if (!byFolder.has(f)) byFolder.set(f, []);
    byFolder.get(f).push(t);
  });
  const names = [...byFolder.keys()].filter((n) => n).sort((a, b) => a.localeCompare(b));
  if (byFolder.has("")) names.push("");
  const closed = readClosedFolders();
  names.forEach((name) => {
    const items = byFolder.get(name);
    const open = !!term || !closed.has(name);
    const head = document.createElement("tr");
    head.className = `tests-folder-row${open ? " open" : ""}${name ? "" : " none"}`;
    const td = document.createElement("td");
    td.colSpan = selectMode ? 6 : 5;
    td.append(
      el("span", { class: "folder-caret", text: "▸" }),
      el("span", { class: "folder-icon", text: name ? " 📁 " : " 📄 " }),
      el("span", { text: name || "No folder" }),
      el("span", { class: "folder-count", text: String(items.length) }),
    );
    head.appendChild(td);
    head.addEventListener("click", () => { if (!term) { setFolderClosed(name, open); render(); } });
    els.testsTableBody.appendChild(head);
    if (open) items.forEach((test) => els.testsTableBody.appendChild(buildTestRow(test)));
  });
}

/* =========================================================
   FOLDERS (from the local draft's topic, via tests.local_draft_id)
   ========================================================= */
function folderOf(test) {
  const draftId = localDraftIdByTest.get(test.id);
  if (!draftId) return "";
  const draft = loadDraft(draftId);
  return draft && typeof draft.topic === "string" ? draft.topic.trim() : "";
}

function readClosedFolders() {
  try { return new Set(JSON.parse(localStorage.getItem(CLOSED_FOLDERS_KEY) || "[]")); } catch { return new Set(); }
}
function setFolderClosed(name, closed) {
  const set = readClosedFolders();
  if (closed) set.add(name); else set.delete(name);
  try { localStorage.setItem(CLOSED_FOLDERS_KEY, JSON.stringify([...set])); } catch { /* ignore */ }
}

/* =========================================================
   SELECT MODE + BULK ACTIONS
   ========================================================= */
function setSelectMode(on) {
  selectMode = on;
  if (!on) selectedIds.clear();
  els.testsSelectModeBtn.hidden = on;
  render();
}

function renderSelectBar() {
  els.testsBulkBar.hidden = !selectMode;
  const n = selectedIds.size;
  els.testsBulkCount.textContent = `${n} selected`;
  [els.testsBulkFolderBtn, els.testsBulkPublishBtn, els.testsBulkUnpublishBtn, els.testsBulkDeleteBtn].forEach((b) => { b.disabled = n === 0; });
}

function selectedTests() {
  return allTests.filter((t) => selectedIds.has(t.id));
}

async function bulkStatus(status) {
  const tests = selectedTests().filter((t) => t.status !== status);
  if (tests.length === 0) { showToast(status === "published" ? "Already published" : "Already unpublished"); return; }
  const word = status === "published" ? "Publish" : "Unpublish";
  const confirmed = await confirmDialog(`${word} ${tests.length} test${tests.length === 1 ? "" : "s"}?${status === "published" ? "" : " Students will lose access until you publish again."}`, { confirmLabel: word });
  if (!confirmed) return;
  let failed = 0;
  for (const t of tests) {
    try { await setTestStatus(t.id, status); } catch { failed += 1; }
  }
  showToast(failed ? `${word}: ${tests.length - failed} done, ${failed} failed` : `${word}ed ${tests.length} test${tests.length === 1 ? "" : "s"}`, failed ? "error" : "success");
  await loadData();
}

async function bulkDelete() {
  const tests = selectedTests();
  if (tests.length === 0) return;
  const names = tests.slice(0, 5).map((t) => `"${t.title}"`).join(", ") + (tests.length > 5 ? ", …" : "");
  const confirmed = await confirmDialog(`Delete ${tests.length} test${tests.length === 1 ? "" : "s"} from Supabase? (${names}) Students will immediately lose access. Your local editor drafts are not deleted.`, { confirmLabel: "Delete" });
  if (!confirmed) return;
  let failed = 0;
  for (const t of tests) {
    try { await deleteSupabaseTest(t.id); selectedIds.delete(t.id); } catch { failed += 1; }
  }
  showToast(failed ? `Deleted ${tests.length - failed}, ${failed} failed` : `Deleted ${tests.length} test${tests.length === 1 ? "" : "s"}`, failed ? "error" : "success");
  await loadData();
}

/** Sets the folder on the LOCAL drafts behind the selected tests. */
function openFolderDialog() {
  const tests = selectedTests();
  if (tests.length === 0) return;
  const withDraft = tests.filter((t) => { const id = localDraftIdByTest.get(t.id); return id && loadDraft(id); });
  const missing = tests.length - withDraft.length;

  const folderNames = new Set();
  Object.keys(listDrafts()).forEach((id) => { const d = loadDraft(id); if (d && d.topic && d.topic.trim()) folderNames.add(d.topic.trim()); });
  const input = el("input", { type: "text", class: "text-input", maxlength: "100", list: "testsFolderOptions", placeholder: "Folder name (empty = no folder)" });
  const dialog = el("dialog", { class: "modal modal-info" });
  const close = () => { dialog.close(); dialog.remove(); };
  const save = () => {
    const name = input.value.trim();
    withDraft.forEach((t) => {
      const d = loadDraft(localDraftIdByTest.get(t.id));
      d.topic = name;
      saveDraft(d);
    });
    close();
    selectedIds.clear();
    render();
    showToast(`Folder set for ${withDraft.length} test${withDraft.length === 1 ? "" : "s"}`, "success");
  };
  dialog.appendChild(el("div", { class: "modal-body" }, [
    el("h2", { text: `Set folder — ${tests.length} test${tests.length === 1 ? "" : "s"}` }),
    el("label", { class: "info-field" }, [el("span", { text: "Folder" }), input]),
    el("datalist", { id: "testsFolderOptions" }, [...folderNames].sort().map((n) => el("option", { value: n }))),
    el("p", { class: "info-hint", style: "margin-top:10px;", text: "Folders are kept with your local editor drafts on this computer (same folders as the admin dashboard)." }),
    missing > 0 ? el("p", { class: "info-hint", style: "color:var(--color-warning);", text: `⚠ ${missing} selected test${missing === 1 ? " has" : "s have"} no local draft on this computer, so ${missing === 1 ? "it" : "they"} can't get a folder.` }) : null,
    el("div", { class: "modal-actions" }, [
      el("button", { type: "button", class: "btn btn-secondary", text: "Cancel", onclick: close }),
      el("button", { type: "button", class: "btn btn-primary", text: "Save", onclick: save, disabled: withDraft.length === 0 ? "" : null }),
    ]),
  ]));
  dialog.addEventListener("cancel", (e) => { e.preventDefault(); close(); });
  document.body.appendChild(dialog);
  dialog.showModal();
  input.focus();
}

function buildTestRow(test) {
  {
    const tr = document.createElement("tr");
    tr.style.borderBottom = "1px solid var(--color-border)";
    const statusColor = { published: "#1e9e5a", draft: "#c98a1e", archived: "#888" }[test.status] || "#888";

    tr.innerHTML = `
      <td style="padding:10px 8px;">
        <div>${escapeHtml(test.title)}</div>
        <div class="cat-badge-slot"></div>
      </td>
      <td style="padding:10px 8px;">${test.total_questions || "—"}</td>
      <td style="padding:10px 8px;">${test.total_points || "—"}</td>
      <td style="padding:10px 8px;">
        <span style="color:${statusColor}; font-weight:600; text-transform:capitalize;">${test.status}</span>
      </td>
      <td style="padding:10px 8px; display:flex; gap:6px; flex-wrap:wrap;">
        <button type="button" class="btn btn-primary btn-sm copy-link-btn">Copy Link</button>
        <button type="button" class="btn btn-secondary btn-sm share-btn">Share Link</button>
        <button type="button" class="btn btn-secondary btn-sm preview-btn">Preview</button>
        <button type="button" class="btn btn-secondary btn-sm preview-as-btn">Preview as User</button>
        ${test.status === "published"
          ? `<button type="button" class="btn btn-ghost btn-sm unpublish-btn">Unpublish</button>`
          : `<button type="button" class="btn btn-secondary btn-sm publish-btn">Publish</button>`}
        <button type="button" class="btn btn-ghost btn-sm delete-btn">Delete</button>
      </td>
    `;

    tr.querySelector(".cat-badge-slot").appendChild(categoryBadge(test.category_name));
    tr.querySelector(".copy-link-btn").addEventListener("click", () => copyLinkDirect(test));
    tr.querySelector(".share-btn").addEventListener("click", () => openShareDialog(test));
    tr.querySelector(".preview-btn").addEventListener("click", () => {
      window.open(`../exam.html?testId=${encodeURIComponent(test.id)}&preview=1`, "_blank");
    });
    tr.querySelector(".preview-as-btn").addEventListener("click", () => openPreviewAsDialog(test.id));
    tr.querySelector(".unpublish-btn")?.addEventListener("click", () => changeStatus(test.id, "archived"));
    tr.querySelector(".publish-btn")?.addEventListener("click", () => changeStatus(test.id, "published"));
    tr.querySelector(".delete-btn").addEventListener("click", () => handleDelete(test));

    if (selectMode) {
      const checkTd = document.createElement("td");
      checkTd.className = "tests-check-col";
      const check = el("input", { type: "checkbox", class: "recent-test-check", checked: selectedIds.has(test.id) ? "" : null, "aria-label": `Select ${test.title}` });
      check.addEventListener("change", () => {
        if (check.checked) selectedIds.add(test.id); else selectedIds.delete(test.id);
        tr.classList.toggle("is-selected", check.checked);
        renderSelectBar();
      });
      checkTd.appendChild(check);
      tr.prepend(checkTd);
      if (selectedIds.has(test.id)) tr.classList.add("is-selected");
    }
    return tr;
  }
}

/**
 * Builds the real, absolute, shareable link for a specific test —
 * resolved relative to THIS page's own location (via the URL
 * constructor), so it's correct whether this is running locally, on
 * GitHub Pages under /jft-mock-tests/, or any other path/domain, without
 * hardcoding any of those. Points straight at exam.html?testId=<uuid> —
 * no preview/adminPreview flag — so a real student opening it gets the
 * genuine access-gated flow (login if needed, "Access not approved" if
 * not yet active, a deliberately vague error if not granted THIS test,
 * or straight into the exam if everything checks out).
 */
function buildShareLink(test) {
  // When the link-preview Worker (cloudflare/share-worker.js) is deployed,
  // paste its address here, e.g. "https://share.nihongomocktest.com".
  // Links then show the TEST NAME in WhatsApp/Messenger previews and send
  // real visitors on to the same exam.html page below. Left empty, this
  // falls back to the direct exam.html link exactly as before.
  // Custom domain attached to the nmt-share Worker in Cloudflare
  // (Workers & Pages → nmt-share → Domains & Routes). Old
  // *.workers.dev links keep working — same Worker. No "&v=2" needed on
  // this new domain: link previewers have never cached these URLs.
  const SHARE_WORKER_URL = "https://premium.nihongomocktest.com";
  if (SHARE_WORKER_URL) {
    return `${SHARE_WORKER_URL.replace(/\/$/, "")}/?t=${encodeURIComponent(test.id)}`;
  }
  return new URL(`../exam.html?testId=${encodeURIComponent(test.id)}`, window.location.href).href;
}

function openShareDialog(test) {
  const link = buildShareLink(test);
  els.shareDialogTestTitle.textContent = test.title;
  els.shareLinkInput.value = link;
  els.shareDialogWarning.hidden = test.status === "published";
  els.shareDialog.showModal();
  els.shareLinkInput.focus();
  els.shareLinkInput.select();
}

/**
 * One-click copy straight from the table row — no dialog. If the browser
 * blocks clipboard access, falls back to opening the Share dialog with
 * the link already selected so it can still be copied by hand.
 */
async function copyLinkDirect(test) {
  const link = buildShareLink(test);
  try {
    await navigator.clipboard.writeText(link);
    showToast(
      test.status === "published"
        ? `Link copied: ${test.title}`
        : `Link copied, but "${test.title}" is not published yet`,
      test.status === "published" ? "success" : "error"
    );
  } catch (err) {
    openShareDialog(test);
  }
}

async function copyShareLink() {
  const link = els.shareLinkInput.value;
  try {
    await navigator.clipboard.writeText(link);
    showToast("Link copied", "success");
  } catch (err) {
    // Clipboard API can fail (older browser, non-secure context, denied
    // permission) — the input is already selected as a visible fallback,
    // so the admin can still Ctrl+C it manually.
    els.shareLinkInput.select();
    showToast("Couldn't auto-copy — the link is selected, press Ctrl+C", "error");
  }
}

function openPreviewAsDialog(testId) {
  previewAsTestId = testId;
  els.previewAsSelect.innerHTML = `<option value="">— No specific user (just my own admin preview) —</option>`;
  allUsers.forEach((u) => {
    const opt = document.createElement("option");
    opt.value = u.email;
    opt.textContent = `${u.display_name || u.email} (${u.email})`;
    els.previewAsSelect.appendChild(opt);
  });
  els.previewAsDialog.showModal();
}

async function changeStatus(testId, status) {
  try {
    await setTestStatus(testId, status);
    showToast(status === "published" ? "Published" : "Unpublished", "success");
    await loadData();
  } catch (err) {
    showToast(`Failed: ${err.message || err}`, "error");
  }
}

async function handleDelete(test) {
  const confirmed = await confirmDialog(`Delete "${test.title}" from Supabase? Students will immediately lose access. This does not delete your local editor draft.`, { confirmLabel: "Delete" });
  if (!confirmed) return;
  try {
    await deleteSupabaseTest(test.id);
    showToast("Deleted", "success");
    await loadData();
  } catch (err) {
    showToast(`Failed: ${err.message || err}`, "error");
  }
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

init();
