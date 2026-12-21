/**
 * mediaRetry.js
 * Lets images and audio recover on slow or flaky connections.
 *
 *  1. AUTOMATIC: when an <img> or <audio> fails to load, it is retried
 *     quietly twice (after ~1.5 s and ~3 s), each time with a fresh
 *     "?retry=" query so the browser doesn't reuse the failed response.
 *  2. MANUAL: if it still fails, a "Couldn't load … · Tap to retry"
 *     button appears in its place; tapping it tries again right away.
 *  3. AUDIO: a small "↻ Reload audio" link always sits under the player,
 *     for when playback stalls on a slow connection without an error.
 *
 * Purely additive: the media elements, their src and the exam's own
 * logic are untouched until something actually fails or the person
 * taps a reload button. Safe to call more than once on the same nodes.
 */

const AUTO_RETRIES = 2;
const RETRY_DELAY_MS = 1500;

let stylesInjected = false;
function injectStyles() {
  if (stylesInjected || typeof document === "undefined") return;
  stylesInjected = true;
  const style = document.createElement("style");
  style.id = "nmt-media-retry-styles";
  style.textContent = `
.media-retry-btn { display: flex; align-items: center; justify-content: center; gap: 8px; width: 100%; min-height: 96px; margin: 6px 0; padding: 14px; border: 1.5px dashed var(--color-border, #d1d5db); border-radius: 12px; background: var(--color-surface-alt, #f3f4f6); color: var(--color-text, #111827); font: inherit; font-size: 0.9rem; font-weight: 600; cursor: pointer; text-align: center; }
.media-retry-btn:active { transform: scale(0.99); }
.media-retry-btn svg { width: 20px; height: 20px; flex-shrink: 0; color: var(--color-primary, #1e88e5); }
.media-retry-btn.is-audio { min-height: 52px; }
.media-retry-btn.is-busy { opacity: 0.7; pointer-events: none; }
.media-reload-link { display: inline-flex; align-items: center; gap: 6px; margin: 6px 0 0; padding: 4px 2px; border: none; background: none; color: var(--color-text-muted, #6b7280); font: inherit; font-size: 0.78rem; font-weight: 600; cursor: pointer; }
.media-reload-link svg { width: 14px; height: 14px; }
`;
  document.head.appendChild(style);
}

const RELOAD_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>';

function withRetryParam(url) {
  const clean = String(url).replace(/([?&])retry=\d+(&|$)/, (m, p1, p2) => (p2 ? p1 : ""));
  return `${clean}${clean.includes("?") ? "&" : "?"}retry=${Date.now()}`;
}

function reload(el, originalSrc) {
  const src = withRetryParam(originalSrc);
  if (el.tagName === "AUDIO") {
    const wasAt = el.currentTime || 0;
    el.src = src;
    el.load();
    // Resume near where it was, if it had started playing.
    if (wasAt > 0) el.addEventListener("loadedmetadata", () => { try { el.currentTime = wasAt; } catch { /* ignore */ } }, { once: true });
  } else {
    el.src = src;
  }
}

function attach(el) {
  if (el.dataset.retryBound === "1") return;
  const originalSrc = el.getAttribute("src");
  if (!originalSrc) return;
  el.dataset.retryBound = "1";

  const isAudio = el.tagName === "AUDIO";
  let autoTries = 0;
  let button = null;

  const hideButton = () => {
    if (button) { button.remove(); button = null; }
    el.style.display = "";
  };
  const showButton = () => {
    if (button) { button.classList.remove("is-busy"); return; }
    button = document.createElement("button");
    button.type = "button";
    button.className = "media-retry-btn" + (isAudio ? " is-audio" : "");
    button.innerHTML = RELOAD_SVG; // static, trusted markup
    button.appendChild(document.createTextNode(isAudio ? "Couldn't load the audio · Tap to retry" : "Couldn't load the image · Tap to retry"));
    button.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      button.classList.add("is-busy");
      button.lastChild.textContent = "Loading…";
      reload(el, originalSrc);
    });
    el.style.display = "none";
    el.insertAdjacentElement("afterend", button);
  };

  el.addEventListener("error", () => {
    if (autoTries < AUTO_RETRIES) {
      autoTries += 1;
      setTimeout(() => reload(el, originalSrc), RETRY_DELAY_MS * autoTries);
      return;
    }
    showButton();
    if (button) button.lastChild.textContent = isAudio ? "Couldn't load the audio · Tap to retry" : "Couldn't load the image · Tap to retry";
  });
  el.addEventListener(isAudio ? "loadeddata" : "load", () => {
    autoTries = 0;
    hideButton();
  });

  if (isAudio && !el.parentNode?.querySelector(":scope > .media-reload-link")) {
    const link = document.createElement("button");
    link.type = "button";
    link.className = "media-reload-link";
    link.innerHTML = RELOAD_SVG; // static, trusted markup
    link.appendChild(document.createTextNode("Reload audio"));
    link.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      autoTries = 0;
      reload(el, originalSrc);
    });
    el.parentNode?.appendChild(link);
  }

  // An image can fail before this listener exists (cached failure).
  if (!isAudio && el.complete && el.naturalWidth === 0 && originalSrc) {
    el.dispatchEvent(new Event("error"));
  }
}

/** Adds retry behaviour to every <img> and <audio> inside `root`. */
export function enableMediaRetry(root) {
  if (!root || typeof document === "undefined") return;
  injectStyles();
  root.querySelectorAll("img[src], audio[src]").forEach(attach);
}
