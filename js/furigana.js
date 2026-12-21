/**
 * furigana.js
 * Shows readings written as 漢字(かんじ) as real furigana: the reading
 * sits small ABOVE the kanji (<ruby>漢字<rt>かんじ</rt></ruby>) instead of
 * in brackets after it.
 *
 * Works on already-rendered DOM (after renderRichText / textContent), by
 * rewriting TEXT NODES only — no HTML string is ever re-parsed, so it
 * can't open an XSS hole and needs no change to the sanitizer. The
 * stored question data is never changed; every existing test gets it.
 *
 * Only a run of kanji directly followed by a bracketed KANA reading is
 * converted: "C3級(きゅう)" -> C3 + 級 with きゅう above. Brackets with
 * anything else inside — "(A)", "(4℃)", "(see table)" — stay as they are.
 * Both ASCII () and full-width （） brackets are recognised.
 */

const KANJI = "\\u3400-\\u4DBF\\u4E00-\\u9FFF\\uF900-\\uFAFF々〆ヵヶ";
const KANA = "\\u3041-\\u3096\\u30A1-\\u30FA\\u30FC";
const FURIGANA_RE = new RegExp(`([${KANJI}]+)[(（]([${KANA}]+)[)）]`, "g");
const SKIP_TAGS = new Set(["RUBY", "RT", "RP", "SCRIPT", "STYLE", "TEXTAREA", "INPUT", "SELECT", "OPTION", "CODE", "PRE"]);

let stylesInjected = false;
function injectStyles() {
  if (stylesInjected || typeof document === "undefined") return;
  stylesInjected = true;
  const style = document.createElement("style");
  style.id = "nmt-furigana-styles";
  style.textContent = `
ruby.nmt-furi { ruby-position: over; ruby-align: center; }
ruby.nmt-furi rt { font-size: 0.55em; font-weight: 500; line-height: 1; color: var(--color-text-muted, #6b7280); letter-spacing: 0; user-select: none; }
.has-furigana { line-height: 2.15 !important; }
`;
  document.head.appendChild(style);
}

/** True if the text contains at least one 漢字(かな) reading. */
export function hasFurigana(text) {
  FURIGANA_RE.lastIndex = 0;
  return FURIGANA_RE.test(String(text || ""));
}

/** Converts every 漢字(かな) inside `root` to ruby. Returns how many it converted. */
export function applyFurigana(root) {
  if (!root || typeof document === "undefined") return 0;
  injectStyles();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      for (let p = node.parentNode; p && p !== root.parentNode; p = p.parentNode) {
        if (p.nodeType === 1 && SKIP_TAGS.has(p.nodeName)) return NodeFilter.FILTER_REJECT;
      }
      FURIGANA_RE.lastIndex = 0;
      return FURIGANA_RE.test(node.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
    },
  });
  const targets = [];
  while (walker.nextNode()) targets.push(walker.currentNode);

  let count = 0;
  targets.forEach((textNode) => {
    const text = textNode.nodeValue;
    const frag = document.createDocumentFragment();
    let last = 0;
    FURIGANA_RE.lastIndex = 0;
    let m;
    while ((m = FURIGANA_RE.exec(text)) !== null) {
      if (m.index > last) frag.appendChild(document.createTextNode(text.slice(last, m.index)));
      const ruby = document.createElement("ruby");
      ruby.className = "nmt-furi";
      ruby.appendChild(document.createTextNode(m[1]));
      // <rp> keeps "漢字(かんじ)" readable if ruby isn't supported or the
      // text is copied.
      const rpOpen = document.createElement("rp");
      rpOpen.textContent = "(";
      const rt = document.createElement("rt");
      rt.textContent = m[2];
      const rpClose = document.createElement("rp");
      rpClose.textContent = ")";
      ruby.append(rpOpen, rt, rpClose);
      frag.appendChild(ruby);
      last = m.index + m[0].length;
      count += 1;
    }
    if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
    const parent = textNode.parentNode;
    parent.replaceChild(frag, textNode);
    if (parent.nodeType === 1 && parent.classList) parent.classList.add("has-furigana");
  });
  return count;
}
