/**
 * importPage.js
 * Controller for import.html — a single linear flow (no nested
 * dropdowns): pick a file, see a full preview of exactly what will be
 * created, choose New/Replace, resolve any Question Bank id collisions,
 * then import and see the source-vs-imported integrity report.
 */
import { hidePageLoader, initThemeToggle } from "../../js/utils.js?v=6";
import { saveDraft, listDrafts } from "./storage.js?v=3";
import { el, showToast, formatUpdatedAt, generateId } from "./components.js?v=3";
import { buildImportPlan, commitImportPlan, runIntegrityCheck } from "./importAnalyze.js?v=5";
import { importDocumentToDraft, importLegacyV1Test } from "./import.js?v=6";
import { guessSectionName, sortPartsTheoryFirst, guessMergedTitle, totalDuration, mergeSourceTests, mergeDrafts, groupPartsForBulk } from "./importMerge.js?v=3";
import { isQuizArray, quizArrayToSourceTest } from "./importQuizArray.js?v=2";
import { loadDraft } from "./storage.js?v=3";

const els = {
  darkModeToggle: document.getElementById("darkModeToggle"),

  importDropZone: document.getElementById("importDropZone"),
  importFileInput: document.getElementById("importFileInput"),
  validationErrors: document.getElementById("validationErrors"),
  validationErrorList: document.getElementById("validationErrorList"),

  previewFileName: document.getElementById("previewFileName"),
  previewStatGrid: document.getElementById("previewStatGrid"),
  previewSectionBreakdown: document.getElementById("previewSectionBreakdown"),
  previewWarningsBlock: document.getElementById("previewWarningsBlock"),
  previewWarningsList: document.getElementById("previewWarningsList"),
  previewImageConflictsBlock: document.getElementById("previewImageConflictsBlock"),
  previewImageConflictsList: document.getElementById("previewImageConflictsList"),
  previewCollisionsBlock: document.getElementById("previewCollisionsBlock"),
  previewCollisionsList: document.getElementById("previewCollisionsList"),
  previewAmbiguousBlock: document.getElementById("previewAmbiguousBlock"),
  previewAmbiguousList: document.getElementById("previewAmbiguousList"),
  replaceTargetList: document.getElementById("replaceTargetList"),
  previewCancelBtn: document.getElementById("previewCancelBtn"),
  previewImportBtn: document.getElementById("previewImportBtn"),

  sourceReportList: document.getElementById("sourceReportList"),
  importedReportList: document.getElementById("importedReportList"),
  dataLossLine: document.getElementById("dataLossLine"),
  duplicatesLine: document.getElementById("duplicatesLine"),
  mismatchBlock: document.getElementById("mismatchBlock"),
  mismatchList: document.getElementById("mismatchList"),
  successAmbiguousBlock: document.getElementById("successAmbiguousBlock"),
  successAmbiguousList: document.getElementById("successAmbiguousList"),
  openImportedTestBtn: document.getElementById("openImportedTestBtn"),

  mergeDesc: document.getElementById("mergeDesc"),
  mergeTitleInput: document.getElementById("mergeTitleInput"),
  mergeCategoryInput: document.getElementById("mergeCategoryInput"),
  mergePartsList: document.getElementById("mergePartsList"),
  mergeTimeNote: document.getElementById("mergeTimeNote"),
  mergeErrors: document.getElementById("mergeErrors"),
  mergeErrorList: document.getElementById("mergeErrorList"),
  mergeCancelBtn: document.getElementById("mergeCancelBtn"),
  mergeContinueBtn: document.getElementById("mergeContinueBtn"),
  mergeFolderInput: document.getElementById("mergeFolderInput"),
  mergeDurationInput: document.getElementById("mergeDurationInput"),
  mergePassMarksInput: document.getElementById("mergePassMarksInput"),
  bulkFolderInput: document.getElementById("bulkFolderInput"),
  bulkDurationInput: document.getElementById("bulkDurationInput"),
  bulkPassMarksInput: document.getElementById("bulkPassMarksInput"),
  importFolderOptions: document.getElementById("importFolderOptions"),

  bulkDesc: document.getElementById("bulkDesc"),
  bulkSetup: document.getElementById("bulkSetup"),
  bulkCategoryInput: document.getElementById("bulkCategoryInput"),
  bulkDuplicateSelect: document.getElementById("bulkDuplicateSelect"),
  bulkList: document.getElementById("bulkList"),
  bulkErrors: document.getElementById("bulkErrors"),
  bulkErrorList: document.getElementById("bulkErrorList"),
  bulkCancelBtn: document.getElementById("bulkCancelBtn"),
  bulkOneTestBtn: document.getElementById("bulkOneTestBtn"),
  bulkImportBtn: document.getElementById("bulkImportBtn"),
  bulkDone: document.getElementById("bulkDone"),
  bulkDoneLine: document.getElementById("bulkDoneLine"),
  bulkDoneList: document.getElementById("bulkDoneList"),
};

let currentPlan = null;
let currentFileName = "";
let replaceTargetId = null;
let committedDraft = null;
/** Parts waiting in the Merge step: [{ fileName, kind: "source"|"legacy"|"v2", test?, json?, title, duration, sectionName, include }] */
let mergeParts = [];
/** Bulk step state: all parts as read, and the tests they were paired into. */
let bulkAllParts = [];
let bulkGroups = [];
/** Notes from converting quiz-array files, shown in the next Preview. */
let pendingConvertWarnings = [];

function init() {
  initThemeToggle(els.darkModeToggle);
  bindEvents();
  hidePageLoader();
}

function showStep(step) {
  document.getElementById("uploadStep").hidden = step !== "upload";
  document.getElementById("mergeStep").hidden = step !== "merge";
  document.getElementById("bulkStep").hidden = step !== "bulk";
  document.getElementById("previewStep").hidden = step !== "preview";
  document.getElementById("successStep").hidden = step !== "success";
  document.querySelectorAll(".import-step").forEach((s) => {
    // The Merge step is part of "1. Upload" in the step indicator.
    s.classList.toggle("active", s.dataset.step === (step === "merge" || step === "bulk" ? "upload" : step));
    s.classList.toggle("done", (step === "preview" && s.dataset.step === "upload") || (step === "success" && s.dataset.step !== "success"));
  });
}

/* =========================================================
   UPLOAD + VALIDATE
   ========================================================= */
/** Reads one file as JSON. Returns { json } or { error }. */
async function readJsonFile(file) {
  let text;
  try {
    text = await file.text();
  } catch (err) {
    return { error: `${file.name}: couldn't read that file.` };
  }
  try {
    return { json: JSON.parse(text) };
  } catch (err) {
    return { error: `${file.name}: that file isn't valid JSON.` };
  }
}

/**
 * Entry point for the file picker / drop zone. One file with one test
 * keeps the original flow exactly. Two or more files — or one file
 * whose tests[] holds two or more tests — go to the Merge step, where
 * each part becomes one section (e.g. Theory + Practical).
 */
async function handleFiles(fileList) {
  const files = Array.from(fileList || []).filter(Boolean);
  if (files.length === 0) return;
  els.validationErrors.hidden = true;

  const parts = [];
  const errors = [];
  for (const file of files) {
    const { json, error } = await readJsonFile(file);
    if (error) { errors.push(error); continue; }
    if (isQuizArray(json)) {
      // Plain question list ([{ sid, question, choices: [{ text, is_correct }] }]) —
      // converted to the tests[] source shape, titled from the file name.
      const { test, warnings } = quizArrayToSourceTest(json, file.name);
      parts.push({ fileName: file.name, kind: "source", test, title: test.title, duration: test.duration, warnings });
    } else if (Array.isArray(json)) {
      errors.push(`${file.name}: is a list, but not of questions with "question" and "choices".`);
    } else if (Array.isArray(json.sections)) {
      parts.push({ fileName: file.name, kind: "v2", json, title: json.title || "", duration: json.duration });
    } else if (Array.isArray(json.tests) && json.tests.length > 0) {
      json.tests.forEach((test) => {
        const isLegacy = Array.isArray(test.questions) && test.questions.some((q) => q.groupId && q.groupType);
        parts.push({ fileName: file.name, kind: isLegacy ? "legacy" : "source", test, title: test.title || "", duration: test.duration });
      });
    } else if (files.length === 1) {
      // Let the single-file path give its usual specific message.
      currentFileName = file.name;
      handleJson(json);
      return;
    } else {
      const foundKeys = Object.keys(json || {}).slice(0, 6).join(", ") || "(empty object)";
      errors.push(Array.isArray(json && json.tests)
        ? `${file.name}: its tests[] array is empty — nothing to import.`
        : `${file.name}: has neither a sections[] nor a tests[] array — found: ${foundKeys}.`);
    }
  }
  if (errors.length > 0) { showValidationErrors(errors); return; }

  if (parts.length === 1) {
    currentFileName = files[0].name;
    pendingConvertWarnings = parts[0].warnings || [];
    handleJson(files.length === 1 && parts[0].kind !== "v2" ? { tests: [parts[0].test] } : parts[0].json || { tests: [parts[0].test] });
    return;
  }
  // Exactly 2 parts: the classic Theory + Practical merge into one test.
  // More: pair them (Theory 01 + Practical 01, ...) — one test per pair
  // goes to the Bulk step; if they all pair into ONE test, Merge step.
  if (parts.length === 2) { openMergeStep(parts); return; }
  const groups = groupPartsForBulk(parts);
  if (groups.length <= 1) { openMergeStep(parts); return; }
  openBulkStep(parts, groups);
}

/** Original single-file flow (unchanged behaviour). */
function handleJson(json) {

  // Files already in this admin's own v2 export shape (sections[] at the
  // top level — e.g. re-importing a file this admin exported earlier)
  // need none of the passage/section-detection below: there's nothing
  // ambiguous to preview, every group/section is already explicit. Same
  // for the old pre-Question-Bank v1 shape when its records carry the
  // groupId/groupType round-trip metadata the old admin used to write —
  // both go straight through, matching the previous (now-retired) quick
  // import modal's behavior for these two shapes.
  if (Array.isArray(json.sections)) {
    quickImport(() => importDocumentToDraft(json));
    return;
  }
  if (Array.isArray(json.tests)) {
    if (json.tests.length === 0) {
      showValidationErrors(["This file's tests[] array is empty — there's nothing to import."]);
      return;
    }
    const test = json.tests[0];
    const hasLegacyGroupMeta = Array.isArray(test.questions) && test.questions.some((q) => q.groupId && q.groupType);
    if (hasLegacyGroupMeta) {
      quickImport(() => importLegacyV1Test(test));
      return;
    }
    // The shape this page's spec is actually about: tests[].questions[]
    // with no explicit grouping — passage headers and sections need to
    // be detected, so this DOES get the full preview.
    const plan = buildImportPlan(json);
    if (!plan.valid) {
      showValidationErrors(plan.errors);
      return;
    }
    plan.warnings.push(...pendingConvertWarnings);
    pendingConvertWarnings = [];
    currentPlan = plan;
    renderPreview(plan);
    showStep("preview");
    return;
  }

  const foundKeys = Object.keys(json).slice(0, 6).join(", ") || "(empty object)";
  showValidationErrors([`This file has neither a sections[] nor a tests[] array — found: ${foundKeys}.`]);
}

/* =========================================================
   FOLDER / TIME / PASS MARKS (shared by Merge + Bulk)
   ========================================================= */
/** Existing folder names (draft.topic) for the input suggestions. */
function fillFolderSuggestions() {
  const names = new Set();
  Object.keys(listDrafts()).forEach((id) => {
    const d = loadDraft(id);
    const t = d && typeof d.topic === "string" ? d.topic.trim() : "";
    if (t) names.add(t);
  });
  els.importFolderOptions.innerHTML = "";
  [...names].sort((a, b) => a.localeCompare(b)).forEach((n) => els.importFolderOptions.appendChild(el("option", { value: n })));
}

/** Positive whole number from an input, or null when empty/invalid. */
function positiveNumber(input) {
  const v = Number(String(input.value || "").trim());
  return input.value.trim() !== "" && isFinite(v) && v > 0 ? Math.round(v) : null;
}

/** Reads folder/time/pass marks. Returns { values, errors }. */
function readInfoFields(folderInput, durationInput, passMarksInput) {
  const errors = [];
  const duration = positiveNumber(durationInput);
  const passMarks = positiveNumber(passMarksInput);
  const bad = (input, value) => (input.validity && input.validity.badInput) || (input.value.trim() !== "" && value === null);
  if (bad(durationInput, duration)) errors.push("Time limit must be a positive number of minutes.");
  if (bad(passMarksInput, passMarks)) errors.push("Pass marks must be a positive number.");
  return { values: { topic: folderInput.value.trim(), duration, passMarks }, errors };
}

/* =========================================================
   MERGE (2+ parts -> one test, one section per part)
   ========================================================= */
function openMergeStep(parts) {
  mergeParts = sortPartsTheoryFirst(
    parts.map((p, i) => ({ ...p, sectionName: guessSectionName(p.title, p.fileName, i), include: true }))
  );
  const fileNames = [...new Set(parts.map((p) => p.fileName))];
  els.mergeDesc.textContent = `${parts.length} parts found in ${fileNames.join(" + ")}. Each part becomes one section of a single test. Untick a part to leave it out.`;
  els.mergeTitleInput.value = guessMergedTitle(mergeParts.map((p) => p.title));
  const firstCategory = mergeParts
    .map((p) => (p.test ? p.test.categoryName : p.json && p.json.categoryName) || "")
    .find((c) => c && c !== "General");
  const looksWarehouse = mergeParts.some((p) => /warehouse|倉庫/i.test(`${p.title} ${p.fileName}`));
  els.mergeCategoryInput.value = firstCategory || (looksWarehouse ? "SSW Warehouse" : "");
  els.mergeErrors.hidden = true;
  fillFolderSuggestions();
  els.mergeFolderInput.value = "";
  els.mergePassMarksInput.value = "";
  els.mergeDurationInput.value = "";
  renderMergeParts();
  const total = totalDuration(mergeParts);
  if (total !== null) els.mergeDurationInput.value = String(total);
  showStep("merge");
}

function renderMergeParts() {
  els.mergePartsList.innerHTML = "";
  mergeParts.forEach((part, i) => {
    const include = el("input", { type: "checkbox", checked: part.include ? "" : null, "aria-label": "Include this part" });
    include.addEventListener("change", () => { part.include = include.checked; updateMergeTimeNote(); });

    const nameInput = el("input", { type: "text", class: "merge-input", value: part.sectionName, maxlength: "100", "aria-label": "Section name" });
    nameInput.addEventListener("input", () => { part.sectionName = nameInput.value; updateMergeTimeNote(); });

    const qCount = part.test && Array.isArray(part.test.questions) ? part.test.questions.length : null;
    const sourceText = `${part.title || "Untitled"} — ${part.fileName}${qCount !== null ? ` · ${qCount} records` : ""}`;

    const up = el("button", { type: "button", class: "merge-move-btn", text: "▲", "aria-label": "Move up", disabled: i === 0 ? "" : null });
    const down = el("button", { type: "button", class: "merge-move-btn", text: "▼", "aria-label": "Move down", disabled: i === mergeParts.length - 1 ? "" : null });
    up.addEventListener("click", () => moveMergePart(i, -1));
    down.addEventListener("click", () => moveMergePart(i, 1));

    els.mergePartsList.appendChild(
      el("div", { class: "merge-part" }, [
        el("label", { class: "merge-part-include", title: "Include this part" }, [include, el("span", { class: "merge-part-num", text: String(i + 1) })]),
        el("div", { class: "merge-part-body" }, [nameInput, el("span", { class: "merge-part-source", text: sourceText })]),
        el("div", { class: "merge-part-moves" }, [up, down]),
      ])
    );
  });
  updateMergeTimeNote();
}

function moveMergePart(index, delta) {
  const target = index + delta;
  if (target < 0 || target >= mergeParts.length) return;
  [mergeParts[index], mergeParts[target]] = [mergeParts[target], mergeParts[index]];
  renderMergeParts();
}

function updateMergeTimeNote() {
  const included = mergeParts.filter((p) => p.include);
  const total = totalDuration(included);
  if (total === null) {
    els.mergeTimeNote.textContent = "Time limit: not every part has one — set it in the editor after import.";
    return;
  }
  const detail = included.map((p) => `${(p.sectionName || "").trim() || "?"} ${p.duration} min`).join(" + ");
  els.mergeTimeNote.textContent = `Time limit: ${total} min (${detail}). You can change it in the editor.`;
}

function showMergeErrors(errors) {
  els.mergeErrorList.innerHTML = "";
  errors.forEach((e) => els.mergeErrorList.appendChild(el("li", { text: e })));
  els.mergeErrors.hidden = false;
}

function continueMerge() {
  els.mergeErrors.hidden = true;
  const title = els.mergeTitleInput.value.trim();
  const categoryName = els.mergeCategoryInput.value.trim();
  const included = mergeParts.filter((p) => p.include);

  if (included.length === 0) { showMergeErrors(["Tick at least one part."]); return; }
  const info = readInfoFields(els.mergeFolderInput, els.mergeDurationInput, els.mergePassMarksInput);
  if (info.errors.length > 0) { showMergeErrors(info.errors); return; }
  const infoOverrides = {
    ...(info.values.topic ? { topic: info.values.topic } : {}),
    ...(info.values.duration !== null ? { duration: info.values.duration } : {}),
    ...(info.values.passMarks !== null ? { passMarks: info.values.passMarks } : {}),
  };

  // Only one part left: import it on its own through the normal flow.
  if (included.length === 1) {
    const p = included[0];
    currentFileName = p.fileName;
    pendingConvertWarnings = p.warnings || [];
    const overrides = { ...(title ? { title } : {}), ...(categoryName ? { categoryName } : {}), ...infoOverrides };
    handleJson(p.kind === "v2" ? { ...p.json, ...overrides } : { tests: [{ ...p.test, ...overrides }] });
    return;
  }

  const errors = [];
  if (!title) errors.push("Type a test title.");
  const names = included.map((p) => (p.sectionName || "").trim());
  if (names.some((n) => !n)) errors.push("Every section needs a name.");
  const dupes = names.filter((n, i) => n && names.indexOf(n) !== i);
  if (dupes.length > 0) errors.push(`Section names must be different: "${[...new Set(dupes)].join('", "')}".`);
  if (errors.length > 0) { showMergeErrors(errors); return; }
  included.forEach((p, i) => { p.sectionName = names[i]; });

  currentFileName = [...new Set(included.map((p) => p.fileName))].join(" + ");

  // Best path: every part is the tests[].questions[] source shape ->
  // one merged source document -> the normal Preview step.
  if (included.every((p) => p.kind === "source")) {
    const merged = mergeSourceTests(included.map((p) => ({ test: p.test, sectionName: p.sectionName })), { title, categoryName, ...infoOverrides });
    const plan = buildImportPlan(merged);
    if (!plan.valid) { showMergeErrors(plan.errors); return; }
    included.forEach((p) => (p.warnings || []).forEach((w) => plan.warnings.push(`${p.sectionName} ${w}`)));
    currentPlan = plan;
    renderPreview(plan);
    showStep("preview");
    return;
  }

  // Mixed / v2 / legacy files: import each part to a draft, then merge.
  // Validate every source part BEFORE anything is written to the bank.
  const plans = new Map();
  for (const p of included) {
    if (p.kind !== "source") continue;
    const plan = buildImportPlan({ tests: [p.test] });
    if (!plan.valid) { showMergeErrors(plan.errors.map((e) => `${p.sectionName}: ${e}`)); return; }
    plans.set(p, plan);
  }
  let mergedDraft;
  try {
    const drafts = included.map((p) => {
      if (p.kind === "v2") return { draft: importDocumentToDraft(p.json), sectionName: p.sectionName };
      if (p.kind === "legacy") return { draft: importLegacyV1Test(p.test), sectionName: p.sectionName };
      return { draft: commitImportPlan(plans.get(p), { mode: "new", duplicateResolution: "use-existing" }).draft, sectionName: p.sectionName };
    });
    mergedDraft = mergeDrafts(drafts, { title, categoryName, ...infoOverrides });
  } catch (err) {
    showMergeErrors([err.message || "Merge failed."]);
    return;
  }
  quickImport(() => mergedDraft);
}

/* =========================================================
   BULK (many files -> many tests, paired by number)
   ========================================================= */
function partLabel(p) {
  const n = p.test && Array.isArray(p.test.questions) ? `, ${p.test.questions.length} records` : "";
  return `${p.title || "Untitled"} (${p.fileName}${n})`;
}

function groupProblem(group) {
  const names = group.parts.map((p) => p.sectionName);
  const dupes = [...new Set(names.filter((n, i) => names.indexOf(n) !== i))];
  if (dupes.length > 0) return `${dupes.map((d) => `2+ parts named "${d}"`).join(", ")} — check these files, or import them with the Merge screen.`;
  if (group.parts.length === 1 && /^(Theory|Practical)$/.test(group.parts[0].sectionName)) {
    return `No ${group.parts[0].sectionName === "Theory" ? "Practical" : "Theory"} partner found — will import alone.`;
  }
  return "";
}

function openBulkStep(parts, groups) {
  bulkAllParts = parts;
  bulkGroups = groups.map((g) => {
    const names = g.parts.map((p) => p.sectionName);
    const hasDupes = names.some((n, i) => names.indexOf(n) !== i);
    return { ...g, include: !hasDupes };
  });
  const fileCount = new Set(parts.map((p) => p.fileName)).size;
  els.bulkDesc.textContent = `${parts.length} parts in ${fileCount} file${fileCount === 1 ? "" : "s"} → ${bulkGroups.length} tests. Each Theory + Practical pair becomes one test (Theory section, then Practical section). Untick any test you don't want.`;
  const firstCategory = parts.map((p) => (p.test ? p.test.categoryName : p.json && p.json.categoryName) || "").find((c) => c && c !== "General");
  const looksWarehouse = parts.some((p) => /warehouse|倉庫/i.test(`${p.title} ${p.fileName}`));
  els.bulkCategoryInput.value = firstCategory || (looksWarehouse ? "SSW Warehouse" : "");
  els.bulkErrors.hidden = true;
  fillFolderSuggestions();
  els.bulkFolderInput.value = "";
  els.bulkDurationInput.value = "";
  els.bulkPassMarksInput.value = "";
  els.bulkSetup.hidden = false;
  els.bulkDone.hidden = true;
  renderBulkList();
  showStep("bulk");
}

function renderBulkList() {
  els.bulkList.innerHTML = "";
  bulkGroups.forEach((group, i) => {
    const row = el("div", { class: `bulk-row${group.include ? "" : " bulk-row-off"}` });
    const include = el("input", { type: "checkbox", checked: group.include ? "" : null, "aria-label": "Import this test" });
    include.addEventListener("change", () => { group.include = include.checked; row.classList.toggle("bulk-row-off", !include.checked); });
    const titleInput = el("input", { type: "text", class: "merge-input", value: group.title, maxlength: "200", "aria-label": "Test title" });
    titleInput.addEventListener("input", () => { group.title = titleInput.value; });

    const time = totalDuration(group.parts);
    const partsText = group.parts.map((p) => `${p.sectionName}: ${partLabel(p)}`).join("  +  ") + (time !== null ? `  ·  ${time} min` : "");
    const problem = groupProblem(group);

    row.appendChild(el("label", { class: "merge-part-include", title: "Import this test" }, [include, el("span", { class: "merge-part-num", text: String(i + 1) })]));
    row.appendChild(el("div", { class: "bulk-row-body" }, [
      titleInput,
      el("span", { class: "bulk-row-parts", text: partsText }),
      problem ? el("span", { class: "bulk-row-warn", text: `⚠ ${problem}` }) : null,
      ...group.parts.flatMap((p) => (p.warnings || []).map((w) => el("span", { class: "bulk-row-warn", text: `⚠ ${p.sectionName} ${w}` }))),
    ]));
    els.bulkList.appendChild(row);
  });
}

function showBulkErrors(errors) {
  els.bulkErrorList.innerHTML = "";
  errors.forEach((e) => els.bulkErrorList.appendChild(el("li", { text: e })));
  els.bulkErrors.hidden = false;
}

/**
 * Phase 1 (no writes): check every ticked test and build what's needed
 * to create it. Returns { jobs, errors }. Nothing touches the Question
 * Bank until every test has passed, so a bad file can't leave half an
 * import behind.
 */
function prepareBulkJobs(categoryName, info) {
  const infoOverrides = {
    ...(info.topic ? { topic: info.topic } : {}),
    ...(info.duration !== null ? { duration: info.duration } : {}),
    ...(info.passMarks !== null ? { passMarks: info.passMarks } : {}),
  };
  const jobs = [];
  const errors = [];
  bulkGroups.forEach((group, i) => {
    if (!group.include) return;
    const label = `Test ${i + 1}${group.title ? ` "${group.title}"` : ""}`;
    const title = (group.title || "").trim();
    if (!title) { errors.push(`${label}: type a title.`); return; }
    const names = group.parts.map((p) => p.sectionName);
    if (names.some((n, k) => names.indexOf(n) !== k)) { errors.push(`${label}: two parts have the same section name.`); return; }
    const overrides = { title, ...(categoryName ? { categoryName } : {}), ...infoOverrides };

    if (group.parts.length === 1) {
      const p = group.parts[0];
      if (p.kind === "source") {
        const plan = buildImportPlan({ tests: [{ ...p.test, ...overrides }] });
        if (!plan.valid) { plan.errors.forEach((e) => errors.push(`${label}: ${e}`)); return; }
        jobs.push({ title, kind: "plan", plan });
      } else {
        jobs.push({ title, kind: "direct", part: p, overrides });
      }
      return;
    }

    if (group.parts.every((p) => p.kind === "source")) {
      const merged = mergeSourceTests(group.parts.map((p) => ({ test: p.test, sectionName: p.sectionName })), { title, categoryName, ...infoOverrides });
      const plan = buildImportPlan(merged);
      if (!plan.valid) { plan.errors.forEach((e) => errors.push(`${label}: ${e}`)); return; }
      jobs.push({ title, kind: "plan", plan });
      return;
    }

    const plans = new Map();
    for (const p of group.parts) {
      if (p.kind !== "source") continue;
      const plan = buildImportPlan({ tests: [p.test] });
      if (!plan.valid) { plan.errors.forEach((e) => errors.push(`${label} (${p.sectionName}): ${e}`)); return; }
      plans.set(p, plan);
    }
    jobs.push({ title, kind: "mixed", parts: group.parts, plans, meta: { title, categoryName, ...infoOverrides } });
  });
  return { jobs, errors };
}

function runBulkImport() {
  els.bulkErrors.hidden = true;
  const categoryName = els.bulkCategoryInput.value.trim();
  const duplicateResolution = els.bulkDuplicateSelect.value === "create-copy" ? "create-copy" : "use-existing";
  const info = readInfoFields(els.bulkFolderInput, els.bulkDurationInput, els.bulkPassMarksInput);
  if (info.errors.length > 0) { showBulkErrors(info.errors); return; }
  const { jobs, errors } = prepareBulkJobs(categoryName, info.values);
  if (errors.length > 0) { showBulkErrors(errors); return; }
  if (jobs.length === 0) { showBulkErrors(["Tick at least one test."]); return; }

  els.bulkImportBtn.disabled = true;
  els.bulkImportBtn.textContent = "Importing…";
  const created = [];
  const failed = [];
  jobs.forEach((job) => {
    try {
      let draft;
      if (job.kind === "plan") {
        draft = commitImportPlan(job.plan, { mode: "new", duplicateResolution }).draft;
      } else if (job.kind === "direct") {
        const p = job.part;
        draft = p.kind === "v2" ? importDocumentToDraft({ ...p.json, ...job.overrides }) : importLegacyV1Test({ ...p.test, ...job.overrides });
        draft = { ...draft, id: generateId("test") }; // never overwrite an existing draft that happens to share the file's id
      } else {
        const drafts = job.parts.map((p) => {
          if (p.kind === "v2") return { draft: importDocumentToDraft(p.json), sectionName: p.sectionName };
          if (p.kind === "legacy") return { draft: importLegacyV1Test(p.test), sectionName: p.sectionName };
          return { draft: commitImportPlan(job.plans.get(p), { mode: "new", duplicateResolution }).draft, sectionName: p.sectionName };
        });
        draft = mergeDrafts(drafts, job.meta);
      }
      saveDraft(draft);
      const questions = (draft.sections || []).reduce((sum, s) => sum + (s.groups || []).reduce((gs, g) => gs + (g.questions || []).length, 0), 0);
      created.push({ draft, questions });
    } catch (err) {
      failed.push(`${job.title}: ${err.message || "import failed"}`);
    }
  });

  els.bulkImportBtn.disabled = false;
  els.bulkImportBtn.textContent = "Import";
  renderBulkDone(created, failed);
}

function renderBulkDone(created, failed) {
  els.bulkSetup.hidden = true;
  els.bulkDone.hidden = false;
  els.bulkDoneLine.textContent = `✓ ${created.length} test${created.length === 1 ? "" : "s"} imported as drafts.${failed.length ? ` ${failed.length} failed.` : ""}`;
  els.bulkDoneLine.className = `import-report-line ${failed.length ? "bad" : "ok"}`;
  els.bulkDoneList.innerHTML = "";
  created.forEach(({ draft, questions }) => {
    const sections = (draft.sections || []).map((s) => s.title).join(" + ");
    els.bulkDoneList.appendChild(el("li", {}, [
      el("a", { href: `editor.html?id=${encodeURIComponent(draft.id)}`, text: draft.title }),
      el("span", { text: `${sections} · ${questions} question${questions === 1 ? "" : "s"}` }),
    ]));
  });
  failed.forEach((f) => els.bulkDoneList.appendChild(el("li", { class: "bulk-failed" }, [el("span", { text: `✗ ${f}` })])));
  showToast(`Imported ${created.length} test${created.length === 1 ? "" : "s"}`, failed.length ? "error" : "success");
}

/** Already-unambiguous shapes (clean v2 re-import, or legacy v1 with its own round-trip group metadata) skip the passage/section preview entirely — there's nothing in them that needs a judgment call. */
function quickImport(buildDraft) {
  let draft;
  try {
    draft = buildDraft();
  } catch (err) {
    showValidationErrors([err.message || "Import failed."]);
    return;
  }
  saveDraft(draft);
  showToast(`Imported "${draft.title}"`, "success");
  window.location.href = `editor.html?id=${encodeURIComponent(draft.id)}`;
}

function showValidationErrors(errors) {
  els.validationErrorList.innerHTML = "";
  errors.forEach((e) => els.validationErrorList.appendChild(el("li", { text: e })));
  els.validationErrors.hidden = false;
}

/* =========================================================
   PREVIEW
   ========================================================= */
function statBox(label, value) {
  return el("div", { class: "stat-box" }, [el("span", { class: "stat-label", text: label }), el("span", { class: "stat-value", text: String(value) })]);
}

function renderPreview(plan) {
  els.previewFileName.textContent = `${currentFileName} — "${plan.sourceTest.title || "Untitled Test"}"`;

  els.previewStatGrid.innerHTML = "";
  [
    ["Questions", plan.stats.realQuestions],
    ["Sections", plan.sectionOrder.length],
    ["Passage Groups", plan.stats.passageGroups],
    ["Listening", plan.stats.listeningQuestions],
    ["With Image", plan.stats.imageQuestions],
    ["Audio Files", plan.stats.audioFiles],
  ].forEach(([label, value]) => els.previewStatGrid.appendChild(statBox(label, value)));

  els.previewSectionBreakdown.innerHTML = "";
  // Dynamic now — one row per ACTUAL section this file has, in source
  // order, with its real name — not always exactly 4 fixed rows
  // regardless of what the file actually contained (see
  // importAnalyze.js's classifySections/buildImportPlan).
  plan.stats.perSection.forEach(({ title, count }) => {
    els.previewSectionBreakdown.appendChild(
      el("div", { class: "import-section-row" }, [
        el("span", { class: "import-section-row-title", text: title }),
        el("span", { class: "import-section-row-count", text: `${count} question${count === 1 ? "" : "s"}` }),
      ])
    );
  });

  els.previewWarningsBlock.hidden = plan.warnings.length === 0;
  els.previewWarningsList.innerHTML = "";
  plan.warnings.forEach((w) => els.previewWarningsList.appendChild(el("li", { text: w })));

  els.previewImageConflictsBlock.hidden = plan.imageConflicts.length === 0;
  els.previewImageConflictsList.innerHTML = "";
  plan.imageConflicts.forEach((c) => {
    els.previewImageConflictsList.appendChild(el("li", { text: `Q ${c.questionId} — "${(c.question || "").slice(0, 60)}"` }));
  });

  els.previewCollisionsBlock.hidden = plan.existingBankCollisions.length === 0;
  els.previewCollisionsList.innerHTML = "";
  plan.existingBankCollisions.forEach((c) => {
    els.previewCollisionsList.appendChild(el("li", { text: `"${c.id}" already exists in the Question Bank.` }));
  });

  els.previewAmbiguousBlock.hidden = plan.ambiguous.length === 0;
  els.previewAmbiguousList.innerHTML = "";
  plan.ambiguous.forEach((a) => {
    // a.assignedSection is now already the real (verbatim or
    // fallback-human-readable) section title itself — see
    // classifySections in importAnalyze.js — not a short key needing
    // a lookup against a fixed list.
    els.previewAmbiguousList.appendChild(el("li", { text: `"${(a.question || "").slice(0, 60)}" — assigned to ${a.assignedSection}, no strong signal either way.` }));
  });

  renderReplaceTargetList();
}

function renderReplaceTargetList() {
  const index = listDrafts();
  const entries = Object.values(index).sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
  els.replaceTargetList.innerHTML = "";
  replaceTargetId = null;

  if (entries.length === 0) {
    els.replaceTargetList.appendChild(el("p", { class: "empty-recent", text: "No existing tests to replace yet." }));
    return;
  }
  entries.forEach((entry, i) => {
    const radio = el("input", { type: "radio", name: "replaceTarget", value: entry.id, checked: i === 0 ? "" : null });
    radio.addEventListener("change", () => { replaceTargetId = entry.id; });
    if (i === 0) replaceTargetId = entry.id;
    els.replaceTargetList.appendChild(
      el("label", { class: "dialog-radio-option" }, [radio, el("span", { text: `${entry.title || "Untitled Test"} — ${entry.questionCount} question${entry.questionCount === 1 ? "" : "s"}, updated ${formatUpdatedAt(entry.updatedAt)}` })])
    );
  });
}

/* =========================================================
   COMMIT
   ========================================================= */
async function performImport() {
  const mode = document.querySelector('input[name="importMode"]:checked').value;
  if (mode === "replace" && !replaceTargetId) {
    showToast("No existing test selected to replace.", "error");
    return;
  }
  const duplicateResolutionInput = document.querySelector('input[name="duplicateResolution"]:checked');
  const duplicateResolution = duplicateResolutionInput ? duplicateResolutionInput.value : "use-existing";

  els.previewImportBtn.disabled = true;
  els.previewImportBtn.textContent = "Importing…";

  const { draft, idRemap } = commitImportPlan(currentPlan, { mode, existingDraftId: replaceTargetId, duplicateResolution });
  saveDraft(draft);
  committedDraft = draft;

  const report = runIntegrityCheck(currentPlan, draft, idRemap);
  renderSuccess(report);
  showStep("success");

  els.previewImportBtn.disabled = false;
  els.previewImportBtn.textContent = "Import";
}

/* =========================================================
   SUCCESS
   ========================================================= */
function reportRow(label, value) {
  return el("li", {}, [el("span", { text: label }), el("span", { text: String(value) })]);
}

function renderSuccess(report) {
  els.sourceReportList.innerHTML = "";
  [
    ["Tests", report.sourceCounts.tests],
    ["Questions", report.sourceCounts.questions],
    ["Passage Groups", report.sourceCounts.passageGroups],
    ["Images", report.sourceCounts.images],
    ["Audio", report.sourceCounts.audio],
  ].forEach(([l, v]) => els.sourceReportList.appendChild(reportRow(l, v)));

  els.importedReportList.innerHTML = "";
  [
    ["Tests", report.importedCounts.tests],
    ["Questions", report.importedCounts.questions],
    ["Passage Groups", report.importedCounts.passageGroups],
    ["Images", report.importedCounts.images],
    ["Audio", report.importedCounts.audio],
  ].forEach(([l, v]) => els.importedReportList.appendChild(reportRow(l, v)));

  const dataLossCount = report.dataLoss + report.knownImageConflicts.length;
  els.dataLossLine.textContent = `DATA LOSS: ${dataLossCount}`;
  els.dataLossLine.className = `import-report-line ${dataLossCount === 0 ? "ok" : "bad"}`;
  els.duplicatesLine.textContent = `DUPLICATES: ${report.duplicates}`;
  els.duplicatesLine.className = `import-report-line ${report.duplicates === 0 ? "ok" : "bad"}`;

  const allIssues = [
    ...report.mismatches.map((m) => `Q ${m.id} — ${m.field}: source "${JSON.stringify(m.source)}" ≠ imported "${JSON.stringify(m.imported)}"`),
    ...report.knownImageConflicts.map((c) => `Q ${c.questionId} — its own image (${c.ownImageUrl.slice(-30)}) isn't attached; only the passage group's shared image was kept.`),
  ];
  els.mismatchBlock.hidden = allIssues.length === 0;
  els.mismatchList.innerHTML = "";
  allIssues.forEach((m) => els.mismatchList.appendChild(el("li", { text: m })));

  els.successAmbiguousBlock.hidden = currentPlan.ambiguous.length === 0;
  els.successAmbiguousList.innerHTML = "";
  currentPlan.ambiguous.forEach((a) => {
    els.successAmbiguousList.appendChild(el("li", { text: `"${(a.question || "").slice(0, 60)}" — in ${a.assignedSection}, please confirm.` }));
  });
}

/* =========================================================
   EVENTS
   ========================================================= */
function bindEvents() {
  els.importDropZone.addEventListener("click", () => els.importFileInput.click());
  els.importFileInput.addEventListener("change", (e) => {
    handleFiles(e.target.files);
    e.target.value = ""; // so choosing the same file(s) again still fires "change"
  });
  els.importDropZone.addEventListener("dragover", (e) => { e.preventDefault(); els.importDropZone.classList.add("drag-active"); });
  els.importDropZone.addEventListener("dragleave", () => els.importDropZone.classList.remove("drag-active"));
  els.importDropZone.addEventListener("drop", (e) => {
    e.preventDefault();
    els.importDropZone.classList.remove("drag-active");
    handleFiles(e.dataTransfer.files);
  });

  document.querySelectorAll('input[name="importMode"]').forEach((radio) => {
    radio.addEventListener("change", () => {
      const mode = document.querySelector('input[name="importMode"]:checked').value;
      els.replaceTargetList.hidden = mode !== "replace";
    });
  });

  els.mergeCancelBtn.addEventListener("click", () => { mergeParts = []; showStep("upload"); });
  els.mergeContinueBtn.addEventListener("click", continueMerge);

  els.bulkCancelBtn.addEventListener("click", () => { bulkAllParts = []; bulkGroups = []; showStep("upload"); });
  els.bulkOneTestBtn.addEventListener("click", () => openMergeStep(bulkAllParts));
  els.bulkImportBtn.addEventListener("click", runBulkImport);

  els.previewCancelBtn.addEventListener("click", () => { window.location.href = "index.html"; });
  els.previewImportBtn.addEventListener("click", performImport);

  els.openImportedTestBtn.addEventListener("click", () => {
    if (committedDraft) window.location.href = `editor.html?id=${encodeURIComponent(committedDraft.id)}`;
  });
}

init();
