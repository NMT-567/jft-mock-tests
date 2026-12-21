/**
 * submitProgress.js
 * Full-screen "processing" screen shown while an exam is being
 * submitted and scored, instead of only a "Submitting…" button label:
 *
 *   (spinning ring)  Submitting your exam
 *   ✓ Saving your answers
 *   ● Checking your answers…
 *   ○ Preparing your result
 *
 * The steps advance on a timer while the server works; done() ticks
 * them all, shows a check mark and resolves ~0.45 s later so the page
 * can move straight to the result. fail() just closes it, so the
 * exam's own "couldn't submit / retry" modal takes over unchanged.
 *
 * Uses a <dialog> opened with showModal(), so it sits above the
 * "Submit your exam?" confirmation dialog in the browser's top layer.
 * While it shows, the result page's files are prefetched so the next
 * page opens faster.
 */

const STEPS = ["Saving your answers", "Checking your answers", "Preparing your result"];
const STEP_TIMES_MS = [700, 1700];

let stylesInjected = false;
function injectStyles() {
  if (stylesInjected) return;
  stylesInjected = true;
  const style = document.createElement("style");
  style.id = "nmt-submit-progress-styles";
  style.textContent = `
dialog.submit-progress { border: none; padding: 0; margin: auto; width: min(340px, calc(100vw - 40px)); border-radius: 20px; background: var(--color-surface, #fff); color: var(--color-text, #111827); box-shadow: 0 20px 60px rgba(15, 23, 42, 0.25); }
dialog.submit-progress:focus, dialog.submit-progress:focus-visible { outline: none; }
dialog.submit-progress::backdrop { background: rgba(15, 20, 32, 0.6); backdrop-filter: blur(3px); }
.sp-body { padding: 30px 26px 26px; text-align: center; }
.sp-ring { width: 64px; height: 64px; margin: 0 auto 16px; position: relative; }
.sp-ring svg { width: 64px; height: 64px; display: block; }
.sp-ring .sp-track { stroke: var(--color-surface-alt, #eef2f7); }
.sp-ring .sp-arc { stroke: var(--color-primary, #1e88e5); stroke-linecap: round; stroke-dasharray: 60 140; transform-origin: 32px 32px; animation: sp-spin 0.9s linear infinite; }
.sp-ring .sp-check { stroke: #fff; stroke-width: 4; fill: none; stroke-linecap: round; stroke-linejoin: round; stroke-dasharray: 30; stroke-dashoffset: 30; }
.sp-ring .sp-done-bg { fill: var(--color-success, #16a34a); transform-origin: 32px 32px; transform: scale(0); }
dialog.submit-progress.is-done .sp-arc { display: none; }
dialog.submit-progress.is-done .sp-done-bg { animation: sp-pop 0.35s cubic-bezier(.2,1.4,.4,1) forwards; }
dialog.submit-progress.is-done .sp-check { animation: sp-draw 0.3s 0.15s ease-out forwards; }
.sp-title { margin: 0 0 4px; font-size: 1.15rem; font-weight: 800; }
.sp-sub { margin: 0 0 18px; font-size: 0.85rem; color: var(--color-text-muted, #6b7280); }
.sp-steps { list-style: none; margin: 0; padding: 0; text-align: left; display: flex; flex-direction: column; gap: 10px; }
.sp-step { display: flex; align-items: center; gap: 10px; font-size: 0.92rem; color: var(--color-text-muted, #9ca3af); transition: color 0.25s; }
.sp-dot { width: 22px; height: 22px; border-radius: 50%; flex-shrink: 0; border: 2px solid var(--color-border, #d1d5db); display: flex; align-items: center; justify-content: center; transition: all 0.25s; }
.sp-dot svg { width: 13px; height: 13px; stroke: #fff; stroke-width: 3.2; fill: none; opacity: 0; transition: opacity 0.2s; }
.sp-step.is-active { color: var(--color-text, #111827); font-weight: 700; }
.sp-step.is-active .sp-dot { border-color: var(--color-primary, #1e88e5); box-shadow: 0 0 0 4px var(--color-primary-light, #e3f2fd); animation: sp-pulse 1s ease-in-out infinite; }
.sp-step.is-done { color: var(--color-text, #111827); }
.sp-step.is-done .sp-dot { background: var(--color-success, #16a34a); border-color: var(--color-success, #16a34a); box-shadow: none; animation: none; }
.sp-step.is-done .sp-dot svg { opacity: 1; }
@keyframes sp-spin { to { transform: rotate(360deg); } }
@keyframes sp-pop { to { transform: scale(1); } }
@keyframes sp-draw { to { stroke-dashoffset: 0; } }
@keyframes sp-pulse { 50% { box-shadow: 0 0 0 7px var(--color-primary-light, #e3f2fd); } }
@media (prefers-reduced-motion: reduce) {
  .sp-ring .sp-arc, .sp-step.is-active .sp-dot { animation: none; }
}
`;
  document.head.appendChild(style);
}

const TICK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';

function prefetchResultPage({ resultScript, resultCss }) {
  const add = (rel, href, as) => {
    if (!href || document.head.querySelector(`link[rel="${rel}"][href="${href}"]`)) return;
    const link = document.createElement("link");
    link.rel = rel;
    link.href = href;
    if (as) link.as = as;
    document.head.appendChild(link);
  };
  add("prefetch", "result.html", "document");
  add("modulepreload", resultScript);
  add("prefetch", resultCss, "style");
}

/**
 * @param {{ title?: string, resultScript?: string, resultCss?: string }} [opts]
 * @returns {{ done: () => Promise<void>, fail: () => void }}
 */
export function showSubmitProgress(opts = {}) {
  injectStyles();
  try { prefetchResultPage({ resultScript: opts.resultScript, resultCss: opts.resultCss }); } catch { /* prefetch is only a bonus */ }

  const dialog = document.createElement("dialog");
  dialog.className = "submit-progress";
  dialog.setAttribute("aria-live", "polite");
  dialog.innerHTML = `
    <div class="sp-body">
      <div class="sp-ring" aria-hidden="true">
        <svg viewBox="0 0 64 64">
          <circle class="sp-track" cx="32" cy="32" r="27" fill="none" stroke-width="6"/>
          <circle class="sp-arc" cx="32" cy="32" r="27" fill="none" stroke-width="6"/>
          <circle class="sp-done-bg" cx="32" cy="32" r="30"/>
          <path class="sp-check" d="M20 33l8 8 16-17"/>
        </svg>
      </div>
      <h2 class="sp-title"></h2>
      <p class="sp-sub">Please keep this page open.</p>
      <ul class="sp-steps"></ul>
    </div>`;
  dialog.querySelector(".sp-title").textContent = opts.title || "Submitting your exam";
  const list = dialog.querySelector(".sp-steps");
  const items = STEPS.map((label) => {
    const li = document.createElement("li");
    li.className = "sp-step";
    li.innerHTML = `<span class="sp-dot">${TICK}</span>`;
    li.appendChild(document.createTextNode(label));
    list.appendChild(li);
    return li;
  });
  // Esc must not close it while the server is working.
  dialog.addEventListener("cancel", (e) => e.preventDefault());
  document.body.appendChild(dialog);
  try { dialog.showModal(); } catch { dialog.setAttribute("open", ""); }

  const setStep = (index) => items.forEach((li, i) => {
    li.classList.toggle("is-done", i < index);
    li.classList.toggle("is-active", i === index);
  });
  setStep(0);
  const timers = STEP_TIMES_MS.map((ms, i) => setTimeout(() => setStep(i + 1), ms));

  const close = () => {
    timers.forEach(clearTimeout);
    try { dialog.close(); } catch { /* ignore */ }
    dialog.remove();
  };

  return {
    done() {
      timers.forEach(clearTimeout);
      setStep(STEPS.length); // every step ticked
      dialog.classList.add("is-done");
      dialog.querySelector(".sp-title").textContent = "Submitted!";
      dialog.querySelector(".sp-sub").textContent = "Opening your result…";
      // Keep it on screen while the browser opens the result page.
      return new Promise((resolve) => setTimeout(resolve, 450));
    },
    fail: close,
  };
}
