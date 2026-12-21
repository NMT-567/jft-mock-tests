/**
 * categoryTabs.js
 * Small shared helper for the admin lists (Recent Tests on index.html,
 * the published list on tests.html): a row of category tabs with counts
 * ("All 12 | JFT Basic 6 | SSW Warehouse 5 | General 1"), plus a
 * consistent colored category badge. The chosen tab is remembered per
 * page in localStorage (best effort — never required).
 */
import { el } from "./components.js?v=3";

export const ALL_TAB = "__all__";

/** Empty / missing category always shows as "General". */
export function categoryOf(value) {
  const text = String(value || "").trim();
  return text || "General";
}

/** Stable color slot 0-5 for a category name, so a category keeps its color everywhere. */
export function categoryColorIndex(name) {
  if (categoryOf(name) === "General") return "gen"; // neutral gray: "no category"
  let hash = 0;
  for (const ch of String(name)) hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
  return hash % 6;
}

export function categoryBadge(name) {
  const label = categoryOf(name);
  return el("span", { class: `cat-badge cat-${categoryColorIndex(label)}`, text: label });
}

export function loadSavedTab(storageKey) {
  try { return localStorage.getItem(storageKey) || ALL_TAB; } catch { return ALL_TAB; }
}

function saveTab(storageKey, value) {
  try { localStorage.setItem(storageKey, value); } catch { /* ignore */ }
}

/**
 * Renders tabs into `container`.
 * items: array; getCategory(item) -> raw category string.
 * Returns the active tab actually used (falls back to All if the saved
 * tab no longer has any items). onChange(newTab) is called on click.
 */
export function renderCategoryTabs(container, { items, getCategory, active, storageKey, onChange }) {
  const counts = new Map();
  items.forEach((item) => {
    const c = categoryOf(getCategory(item));
    counts.set(c, (counts.get(c) || 0) + 1);
  });
  // Alphabetical, "General" last.
  const names = [...counts.keys()].sort((a, b) => {
    if (a === "General") return 1;
    if (b === "General") return -1;
    return a.localeCompare(b);
  });
  const current = active !== ALL_TAB && !counts.has(active) ? ALL_TAB : active;

  container.innerHTML = "";
  // One category only: tabs add nothing.
  container.hidden = names.length < 2;
  const tabs = [[ALL_TAB, "All", items.length], ...names.map((n) => [n, n, counts.get(n)])];
  tabs.forEach(([value, label, count]) => {
    const isActive = value === current;
    const btn = el("button", {
      type: "button",
      class: `cat-tab${isActive ? " active" : ""}${value === ALL_TAB ? "" : ` cat-tab-${categoryColorIndex(value)}`}`,
      "aria-pressed": isActive ? "true" : "false",
    }, [el("span", { text: label }), el("span", { class: "cat-tab-count", text: String(count) })]);
    btn.addEventListener("click", () => {
      saveTab(storageKey, value);
      onChange(value);
    });
    container.appendChild(btn);
  });
  return current;
}

/** True if `item` belongs in the active tab. */
export function inTab(activeTab, rawCategory) {
  return activeTab === ALL_TAB || categoryOf(rawCategory) === activeTab;
}
