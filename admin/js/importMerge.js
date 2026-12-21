/**
 * importMerge.js
 * Merges several "parts" (e.g. a Theory test and a Practical test, from
 * two files or from one file's tests[] array) into ONE test where each
 * part becomes exactly one section, named by the admin.
 *
 * Two paths:
 *   1. mergeSourceTests() — every part is the tests[].questions[] source
 *      shape. Produces ONE synthetic { tests: [merged] } document that
 *      then goes through the normal buildImportPlan() preview, so the
 *      admin still sees stats, collisions and the integrity report.
 *      Each question is stamped with `__forcedSection` (the admin's
 *      section name); importAnalyze.js honours that before any other
 *      section signal. The stamp never reaches the Question Bank.
 *   2. mergeDrafts() — at least one part is a v2 (sections[]) or legacy
 *      v1 file, which import straight to drafts. Each part's draft
 *      sections are flattened into one section with the chosen name.
 *
 * Ids: if two parts share a question or group id, the later one gets a
 * "-pN" suffix so nothing silently overwrites or merges.
 */
import { generateId, slugify } from "./components.js?v=3";

const THEORY_RE = /theor|thery/i;
const PRACTICAL_RE = /pract/i;

/** Best guess for a part's section name from its test title + file name. */
export function guessSectionName(title, fileName, index) {
  const text = `${title || ""} ${fileName || ""}`;
  if (THEORY_RE.test(text)) return "Theory";
  if (PRACTICAL_RE.test(text)) return "Practical";
  return (title || "").trim() || `Part ${index + 1}`;
}

/** Theory parts first, then Practical, otherwise keep the original order. */
export function sortPartsTheoryFirst(parts) {
  const rank = (p) => (p.sectionName === "Theory" ? 0 : p.sectionName === "Practical" ? 2 : 1);
  return parts
    .map((p, i) => ({ p, i }))
    .sort((a, b) => rank(a.p) - rank(b.p) || a.i - b.i)
    .map((x) => x.p);
}

/** "Warehouse Theory Test 01" -> "Warehouse Test 01". */
export function guessMergedTitle(titles) {
  const first = (titles.find((t) => (t || "").trim()) || "").trim();
  const cleaned = first
    .replace(/\b(theory|thery|practical|practicle|practice)\b/gi, "")
    .replace(/[\s\-–—_|:()]+$/g, "")
    .replace(/^[\s\-–—_|:()]+/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  return cleaned || "Merged Test";
}

function sumIfAllNumbers(values) {
  if (values.length === 0 || !values.every((v) => typeof v === "number" && isFinite(v))) return null;
  return values.reduce((a, b) => a + b, 0);
}

/** meta value if it's a positive number, else the fallback. */
function positiveOr(value, fallback) {
  return typeof value === "number" && isFinite(value) && value > 0 ? value : fallback;
}

/** Total time limit of all parts, or null if any part has none. */
export function totalDuration(parts) {
  return sumIfAllNumbers(parts.map((p) => p.duration));
}

/**
 * parts: [{ test, sectionName }] — every test in tests[].questions[] shape.
 * meta: { title, categoryName }
 * Returns a { tests: [mergedTest] } document for buildImportPlan().
 */
export function mergeSourceTests(parts, meta) {
  const seenQuestionIds = new Set();
  const seenGroupIds = new Set();
  const questions = [];
  const groups = [];
  let anyGroups = false;

  parts.forEach((part, partIndex) => {
    const test = part.test;
    const suffix = `-p${partIndex + 1}`;
    const groupIdMap = new Map();

    (Array.isArray(test.groups) ? test.groups : []).forEach((g) => {
      anyGroups = true;
      let id = g.id;
      if (id && seenGroupIds.has(id)) id = `${id}${suffix}`;
      if (id) seenGroupIds.add(id);
      groupIdMap.set(g.id, id);
      groups.push({ ...g, id });
    });

    (Array.isArray(test.questions) ? test.questions : []).forEach((q) => {
      let id = q.id;
      if (id && seenQuestionIds.has(id)) id = `${id}${suffix}`;
      if (id) seenQuestionIds.add(id);
      const copy = { ...q, id, __forcedSection: part.sectionName };
      if (q.questionGroupId && groupIdMap.has(q.questionGroupId)) {
        copy.questionGroupId = groupIdMap.get(q.questionGroupId);
      }
      questions.push(copy);
    });
  });

  const first = parts[0].test;
  const merged = {
    ...first,
    title: meta.title || first.title || "Merged Test",
    categoryName: meta.categoryName || first.categoryName || "General",
    topic: meta.topic ?? first.topic ?? "",
    duration: positiveOr(meta.duration, sumIfAllNumbers(parts.map((p) => p.test.duration)) ?? first.duration),
    passMarks: positiveOr(meta.passMarks, sumIfAllNumbers(parts.map((p) => p.test.passMarks))),
    noTimeLimit: parts.every((p) => !!p.test.noTimeLimit),
    questions,
  };
  if (anyGroups) merged.groups = groups;
  else delete merged.groups;
  return { tests: [merged] };
}

/**
 * parts: [{ draft, sectionName }] — drafts already built by the normal
 * importers. meta: { title, categoryName }. Returns one merged draft.
 */
export function mergeDrafts(parts, meta) {
  const usedSectionIds = new Set();
  const usedGroupIds = new Set();

  const sections = parts.map((part) => {
    const groups = [];
    (part.draft.sections || []).forEach((s) => {
      (s.groups || []).forEach((g) => {
        let id = g.id || generateId("group");
        if (usedGroupIds.has(id)) id = generateId("group");
        usedGroupIds.add(id);
        groups.push({ ...g, id });
      });
    });
    let id = `sec-${slugify(part.sectionName) || "part"}`;
    let n = 2;
    while (usedSectionIds.has(id)) { id = `sec-${slugify(part.sectionName) || "part"}-${n}`; n += 1; }
    usedSectionIds.add(id);
    return { id, title: part.sectionName, groups };
  });

  const first = parts[0].draft;
  return {
    ...first,
    id: generateId("test"),
    title: meta.title || first.title || "Merged Test",
    categoryName: meta.categoryName || first.categoryName || "General",
    topic: meta.topic ?? first.topic ?? "",
    duration: positiveOr(meta.duration, sumIfAllNumbers(parts.map((p) => p.draft.duration)) ?? first.duration),
    passMarks: positiveOr(meta.passMarks, sumIfAllNumbers(parts.map((p) => p.draft.passMarks))),
    noTimeLimit: parts.every((p) => !!p.draft.noTimeLimit),
    status: "draft",
    createdAt: new Date().toISOString(),
    sections,
  };
}

/* =========================================================
   BULK: pair many parts into many tests
   ========================================================= */
const FULLWIDTH_DIGITS = /[\uFF10-\uFF19]/g;
const PART_WORDS = /\b(theory|thery|theoretical|practical|practicle|practice|test|exam|mock)\b/gi;

function toAsciiDigits(text) {
  return String(text || "").replace(FULLWIDTH_DIGITS, (d) => String.fromCharCode(d.charCodeAt(0) - 0xfee0));
}

/**
 * Pair key: the title (or file name) without the Theory/Practical words,
 * with numbers normalised ("01" -> "1"). "Warehouse Theory 01" and
 * "Warehouse Practical 1" both give "warehouse 1".
 */
export function pairKey(part) {
  const base = toAsciiDigits(part.title || String(part.fileName || "").replace(/\.json$/i, ""));
  return base
    .toLowerCase()
    .replace(PART_WORDS, " ")
    .replace(/\d+/g, (n) => String(parseInt(n, 10)))
    .replace(/[^a-z0-9\u3040-\u30ff\u4e00-\u9fff]+/g, " ")
    .trim();
}

function lastNumber(part) {
  const m = toAsciiDigits(`${part.title || ""} ${part.fileName || ""}`).match(/(\d+)(?!.*\d)/);
  return m ? parseInt(m[1], 10) : null;
}

/**
 * Groups parts into tests. Step 1: same pairKey. Step 2: anything still
 * alone is paired by its last number with another lone part of the other
 * kind (Theory <-> Practical). Each group's parts get sectionName and are
 * sorted Theory first. Returns groups in the order they first appear,
 * sorted by number when every group has one.
 */
export function groupPartsForBulk(parts) {
  const named = parts.map((p, i) => ({ ...p, sectionName: p.sectionName || guessSectionName(p.title, p.fileName, i), include: true }));
  const byKey = new Map();
  named.forEach((p) => {
    const key = pairKey(p) || `part-${named.indexOf(p)}`;
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(p);
  });
  let groups = [...byKey.values()];

  // Step 2: pair lone Theory with lone Practical by number.
  const lone = groups.filter((g) => g.length === 1);
  const used = new Set();
  lone.forEach((g) => {
    if (used.has(g)) return;
    const p = g[0];
    const num = lastNumber(p);
    if (num === null) return;
    const partner = lone.find((o) => o !== g && !used.has(o) && lastNumber(o[0]) === num && o[0].sectionName !== p.sectionName);
    if (!partner) return;
    g.push(partner[0]);
    used.add(partner);
  });
  groups = groups.filter((g) => !used.has(g));

  const result = groups.map((g) => ({ parts: sortPartsTheoryFirst(g), number: lastNumber(g[0]) }));
  if (result.every((g) => g.number !== null)) result.sort((a, b) => a.number - b.number);
  return result.map((g) => {
    let title = guessMergedTitle(g.parts.map((p) => p.title || String(p.fileName || "").replace(/\.json$/i, "")));
    if (/^[\d\s\-_.]*$/.test(title)) title = g.number !== null ? `Mock Test ${String(g.number).padStart(2, "0")}` : "Mock Test";
    return { parts: g.parts, title, include: true };
  });
}
