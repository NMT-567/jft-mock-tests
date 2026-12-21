/**
 * importQuizArray.js
 * Converts the "quiz array" JSON format (a top-level ARRAY of questions,
 * e.g. 01_Warehouse_Theory.json):
 *
 *   [{ sid, question: "<img src=…>text", explanation: "<div>…</div>",
 *      choices: [{ text, is_correct }, …] }, …]
 *
 * into the tests[].questions[] source shape the rest of the importer
 * already understands (see importAnalyze.js), so single, merge and bulk
 * import all work on it unchanged.
 *
 *  - The first <img> in the question becomes the question's imageUrl and
 *    is removed from the text (the exam shows imageUrl itself).
 *  - The explanation's HTML paragraphs become plain text, one per line
 *    (the review screen shows explanations as escaped text).
 *  - Ids are stable: "<file-name-slug>-q<sid>", so re-importing the same
 *    file reuses the same Question Bank entries.
 *  - The test title comes from the file name ("01_Warehouse_Theory.json"
 *    -> "01 Warehouse Theory"); each question's section is "Theory" /
 *    "Practical" when the name says so, otherwise the title.
 */
import { slugify } from "./components.js?v=3";
import { guessSectionName } from "./importMerge.js?v=3";

/** True for a non-empty array whose items look like quiz questions. */
export function isQuizArray(json) {
  return Array.isArray(json) && json.length > 0 &&
    json.every((q) => q && typeof q === "object" && typeof q.question === "string" && Array.isArray(q.choices));
}

function parseHtml(html) {
  const template = document.createElement("template");
  template.innerHTML = String(html || "");
  return template.content;
}

/** Plain text of an HTML fragment (entities decoded, <br> kept as a line break). */
function htmlToText(html) {
  const frag = parseHtml(html);
  frag.querySelectorAll("br").forEach((br) => br.replaceWith("\n"));
  return (frag.textContent || "").replace(/\u00a0/g, " ");
}

/** Explanation HTML -> text, one line per block (div/p). */
function explanationToText(html) {
  if (!html) return "";
  const frag = parseHtml(html);
  frag.querySelectorAll("br").forEach((br) => br.replaceWith("\n"));
  const lines = [];
  frag.childNodes.forEach((node) => {
    const text = (node.textContent || "").replace(/\u00a0/g, " ").trim();
    if (text) lines.push(text);
  });
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** Question HTML -> { html without <img>, first image url, extra image count }. */
function splitQuestionImage(html) {
  const frag = parseHtml(html);
  const imgs = [...frag.querySelectorAll("img")];
  const imageUrl = imgs.length > 0 ? (imgs[0].getAttribute("src") || "").trim() || null : null;
  imgs.forEach((img) => img.remove());
  const holder = document.createElement("div");
  holder.appendChild(frag);
  const cleaned = holder.innerHTML
    .replace(/^(\s|<br\s*\/?>)+/i, "")
    .replace(/(\s|<br\s*\/?>)+$/i, "")
    .trim();
  return { html: cleaned, imageUrl, extraImages: Math.max(0, imgs.length - 1) };
}

/** "01_Warehouse_Theory.json" -> "01 Warehouse Theory" */
export function titleFromFileName(fileName) {
  return String(fileName || "")
    .replace(/\.json$/i, "")
    .replace(/[_]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim() || "Imported Test";
}

/**
 * Returns { test, warnings }. `test` is a tests[] entry:
 * { title, questions: [{ id, question, options, correctOption, explanation, marks, imageUrl, section }] }
 */
export function quizArrayToSourceTest(items, fileName) {
  const title = titleFromFileName(fileName);
  const section = guessSectionName(title, fileName, 0);
  const idPrefix = slugify(String(fileName || "quiz").replace(/\.json$/i, ""));
  const usedIds = new Set();
  const warnings = [];

  const questions = items.map((item, index) => {
    const number = item.sid ?? index + 1;
    let id = `${idPrefix}-q${number}`;
    let n = 2;
    while (usedIds.has(id)) { id = `${idPrefix}-q${number}-${n}`; n += 1; }
    usedIds.add(id);

    const { html, imageUrl, extraImages } = splitQuestionImage(item.question);
    if (extraImages > 0) warnings.push(`Q${number}: has ${extraImages + 1} images; only the first is kept.`);

    const options = item.choices.map((c) => htmlToText(c && c.text).trim());
    const correct = item.choices.filter((c) => c && c.is_correct === true);
    let correctOption = null;
    if (correct.length === 1) correctOption = htmlToText(correct[0].text).trim();
    else warnings.push(`Q${number}: ${correct.length === 0 ? "no" : correct.length} correct answer${correct.length === 1 ? "" : "s"} marked — set it in the editor.`);

    return {
      id,
      question: html,
      options,
      correctOption,
      explanation: explanationToText(item.explanation),
      marks: typeof item.marks === "number" ? item.marks : 1,
      imageUrl,
      section,
    };
  });

  return { test: { title, questions }, warnings };
}
