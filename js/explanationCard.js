/**
 * explanationCard.js
 * Builds the review-mode explanation as a structured card:
 *
 *   💡 Explanation                (header)
 *   EN English   paragraph(s) or a term list
 *   NE नेपाली     paragraph(s) or a term list
 *
 * Input is the plain explanation text stored with the attempt. It knows
 * the "English explanation: …" / "नेपाली व्याख्या" layout of the imported
 * quiz files; any other explanation is shown as one nicely styled block.
 * Lines with two or more "term — meaning" pairs become a term list
 * (term in a chip, meaning beside it). Everything is built with
 * textContent — never innerHTML — and furigana is applied afterwards.
 */
import { applyFurigana } from "./furigana.js?v=1";

const EN_MARK = /^\s*English explanation\s*:?\s*/i;
const NE_MARK = /^\s*(नेपाली\s*व्याख्या|Nepali explanation)\s*:?\s*/i;
const DASH = /\s[—–]\s/;

let stylesInjected = false;
function injectStyles() {
  if (stylesInjected || typeof document === "undefined") return;
  stylesInjected = true;
  const style = document.createElement("style");
  style.id = "nmt-explanation-styles";
  style.textContent = `
.review-explanation.expl-card { padding: 0; white-space: normal; color: var(--color-text, #111827); font-size: inherit; }
.expl-card { margin-top: 16px; border: 1px solid var(--color-border, #e5e7eb); border-radius: 14px; overflow: hidden; background: var(--color-surface, #fff); }
.expl-card-head { display: flex; align-items: center; gap: 8px; padding: 10px 14px; background: var(--color-warning-light, #fef3c7); color: var(--color-text, #111827); font-weight: 700; font-size: 0.95rem; }
.expl-card-head svg { width: 18px; height: 18px; flex-shrink: 0; color: #d97706; }
.expl-part { padding: 12px 14px; }
.expl-part + .expl-part { border-top: 1px solid var(--color-border, #e5e7eb); }
.expl-lang { display: inline-flex; align-items: center; gap: 6px; font-size: 0.72rem; font-weight: 700; letter-spacing: 0.02em; padding: 3px 10px; border-radius: 999px; margin-bottom: 8px; }
.expl-lang-en { background: var(--color-primary-light, #e3f2fd); color: var(--color-primary-dark, #1565c0); }
.expl-lang-ne { background: var(--color-success-light, #dcfce7); color: var(--color-success, #15803d); }
.expl-lang-any { background: var(--color-surface-alt, #f3f4f6); color: var(--color-text-muted, #6b7280); }
.expl-text { margin: 0; font-size: 0.95rem; line-height: 1.7; color: var(--color-text, #111827); }
.expl-text + .expl-text { margin-top: 6px; }
.expl-terms { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.expl-term { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 10px; font-size: 0.95rem; line-height: 1.6; color: var(--color-text, #111827); }
.expl-term-word { display: inline-block; padding: 2px 10px; border-radius: 8px; background: var(--color-surface-alt, #f3f4f6); border: 1px solid var(--color-border, #e5e7eb); font-weight: 600; }
.expl-term-word.is-answer { background: var(--color-success-light, #dcfce7); border-color: var(--color-success, #16a34a); }
.expl-term-meaning { flex: 1 1 160px; min-width: 0; }
`;
  document.head.appendChild(style);
}

/** Splits explanation text into [{ lang: "en"|"ne"|"any", lines: [] }]. */
export function parseExplanation(text) {
  const lines = String(text || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const parts = [];
  let current = null;
  lines.forEach((line) => {
    if (EN_MARK.test(line)) {
      current = { lang: "en", lines: [] };
      parts.push(current);
      const rest = line.replace(EN_MARK, "").trim();
      if (rest) current.lines.push(rest);
      return;
    }
    if (NE_MARK.test(line)) {
      current = { lang: "ne", lines: [] };
      parts.push(current);
      const rest = line.replace(NE_MARK, "").trim();
      if (rest) current.lines.push(rest);
      return;
    }
    if (!current) { current = { lang: "any", lines: [] }; parts.push(current); }
    current.lines.push(line);
  });
  return parts.filter((p) => p.lines.length > 0);
}

/**
 * "A — x. B — y. C — z." -> [{term:"A", meaning:"x."}, …] when the line
 * has 2+ dashes; otherwise null (shown as a normal paragraph).
 */
export function parseTermLine(line) {
  const pieces = line.split(DASH);
  if (pieces.length < 3) return null; // needs 2+ "term — meaning" pairs
  const items = [];
  let term = pieces[0].trim();
  for (let i = 1; i < pieces.length; i++) {
    const chunk = pieces[i].trim();
    if (i === pieces.length - 1) {
      items.push({ term, meaning: chunk });
      break;
    }
    // The chunk holds "meaning of this term" + "next term". Split at the
    // last sentence end (. 。 ।); with none, at the last space.
    let cut = -1;
    const re = /[.。।]\s+/g;
    let m;
    while ((m = re.exec(chunk)) !== null) cut = m.index + m[0].length;
    if (cut === -1) cut = chunk.lastIndexOf(" ") + 1;
    if (cut <= 0) return null;
    items.push({ term, meaning: chunk.slice(0, cut).trim() });
    term = chunk.slice(cut).trim();
  }
  if (items.some((it) => !it.term || !it.meaning || it.term.length > 40)) return null;
  return items;
}

const BULB_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.3 1 2.1V17h6v-.2c0-.8.4-1.6 1-2.1A7 7 0 0 0 12 2z"/></svg>';

/**
 * @param {string} text - stored explanation
 * @param {{ correctOption?: string }} [opts] - used to highlight the right term
 * @returns {HTMLElement}
 */
export function buildExplanationCard(text, opts = {}) {
  injectStyles();
  const card = document.createElement("div");
  card.className = "review-explanation expl-card";

  const head = document.createElement("div");
  head.className = "expl-card-head";
  head.innerHTML = BULB_SVG; // static, trusted markup
  head.appendChild(document.createTextNode("Explanation"));
  card.appendChild(head);

  const correct = String(opts.correctOption || "").trim();
  const parts = parseExplanation(text);
  parts.forEach((part) => {
    const section = document.createElement("div");
    section.className = "expl-part";
    const lang = document.createElement("span");
    lang.className = `expl-lang expl-lang-${part.lang}`;
    lang.textContent = part.lang === "en" ? "EN · English" : part.lang === "ne" ? "NE · नेपाली" : "Explanation";
    if (part.lang !== "any" || parts.length > 1) section.appendChild(lang);

    part.lines.forEach((line) => {
      const terms = parseTermLine(line);
      if (terms) {
        const list = document.createElement("ul");
        list.className = "expl-terms";
        terms.forEach(({ term, meaning }) => {
          const li = document.createElement("li");
          li.className = "expl-term";
          const word = document.createElement("span");
          word.className = "expl-term-word" + (correct && term === correct ? " is-answer" : "");
          word.textContent = term;
          const mean = document.createElement("span");
          mean.className = "expl-term-meaning";
          mean.textContent = meaning;
          li.append(word, mean);
          list.appendChild(li);
        });
        section.appendChild(list);
      } else {
        const p = document.createElement("p");
        p.className = "expl-text";
        p.textContent = line;
        section.appendChild(p);
      }
    });
    card.appendChild(section);
  });

  applyFurigana(card);
  return card;
}
