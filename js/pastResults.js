/**
 * pastResults.js — the "You have completed this test" screen shown when
 * a student opens a SHARED link for a test they already finished
 * (see exam.js → showPastResultsIfDone). NMT purple brand, light + dark
 * (html[data-theme="dark"]), animated (ring fill, count-up, growing
 * bars, staggered rows, shiny button) and still for reduced motion.
 *
 * renderPastResults({ attempts, test, onRetake })
 *   attempts: submitted test_attempts rows {id, submitted_at, result},
 *             newest first.
 *   test:     the normalized test from loader.js (title, category,
 *             durationMinutes, noTimeLimit, totalQuestions).
 *   onRetake: called when "Take test again" is pressed.
 */

const STYLE_ID = "nmt-past-results-style";

const CSS = `
.prx{--deep:#4d328f;--p:#6b46c1;--pb:#906de0;--soft:#c7b1f3;--pale:#efeafe;--lav:#ddccfb;--mint:#d6f1f1;--mintt:#0f6e56;
  --bg:#f6f3ff;--s:#fff;--sa:#f1ecfd;--br:#e6defb;--t:#231a3d;--m:#6e6690;--g:#16a34a;--gl:#dcfce7;--r:#dc2626;--rl:#fee2e2;
  --w:#b45309;--wl:#fef3c7;--track:#ece4fd;--shadow:0 10px 30px rgba(77,50,143,.14)}
html[data-theme="dark"] .prx{--deep:#2a1c55;--p:#8b6ae6;--pb:#a68cf0;--soft:#5a43a8;--pale:#2b2150;--lav:#3a2d6b;--mint:#163b3b;--mintt:#7fe0c8;
  --bg:#120e24;--s:#1c1636;--sa:#251d45;--br:#30275a;--t:#ece8fb;--m:#a69fc8;--g:#4ade80;--gl:#12351f;--r:#f87171;--rl:#3a1616;
  --w:#fbbf24;--wl:#3a2c0c;--track:#2b2150;--shadow:0 10px 30px rgba(0,0,0,.45)}
.prx{position:fixed;inset:0;z-index:9999;overflow-y:auto;background:var(--bg);color:var(--t);font-family:inherit;-webkit-overflow-scrolling:touch}
.prx *{box-sizing:border-box}
.prx-wrap{max-width:460px;margin:0 auto;padding-bottom:28px}
.prx-hero{position:relative;overflow:hidden;color:#fff;text-align:center;padding:26px 18px 78px;
  background:linear-gradient(135deg,#4d328f 0%,#6b46c1 45%,#906de0 100%)}
html[data-theme="dark"] .prx-hero{background:linear-gradient(135deg,#21164a 0%,#3a2878 55%,#5a43a8 100%);color:#ece8fb}
.prx-hero::before{content:"";position:absolute;width:260px;height:260px;border-radius:50%;top:-120px;right:-80px;
  background:radial-gradient(circle,rgba(214,241,241,.35),transparent 70%)}
.prx-waves{position:absolute;left:0;bottom:-1px;width:100%;height:80px;display:block}
.prx-waves path{transform-box:fill-box}
.prx-w1{animation:prxDrift 14s linear infinite}
.prx-w2{animation:prxDrift 20s linear infinite reverse}
@keyframes prxDrift{from{transform:translateX(0)}to{transform:translateX(-50%)}}
.prx-chip-top{position:relative;display:inline-block;font-size:12px;background:rgba(255,255,255,.2);padding:4px 12px;border-radius:999px;margin-bottom:8px;backdrop-filter:blur(4px)}
.prx-title{position:relative;font-size:1.2rem;font-weight:700;line-height:1.3;margin:0}
.prx-sub{position:relative;font-size:.85rem;opacity:.9;margin-top:4px}
.prx-card{position:relative;margin:-50px 14px 0;background:var(--s);border:1px solid var(--br);border-radius:22px;box-shadow:var(--shadow);
  padding:18px 16px 18px;text-align:center;animation:prxUp .55s cubic-bezier(.2,.8,.2,1) both}
@keyframes prxUp{from{opacity:0;transform:translateY(24px)}to{opacity:1;transform:none}}
.prx-ring{display:block;margin:0 auto}
.prx-ring .arc{transition:stroke-dashoffset 1.3s cubic-bezier(.2,.8,.2,1)}
.prx-num{font-size:30px;font-weight:700;fill:var(--t)}
.prx-lbl{font-size:11px;fill:var(--m)}
.prx-chips{display:flex;justify-content:center;gap:6px;flex-wrap:wrap;margin:6px 0 10px}
.prx-chip{font-size:12px;font-weight:600;padding:4px 10px;border-radius:999px;animation:prxPop .45s cubic-bezier(.3,1.5,.5,1) both}
.prx-chip:nth-child(2){animation-delay:.12s}
@keyframes prxPop{from{opacity:0;transform:scale(.7)}to{opacity:1;transform:none}}
.prx-pass{background:var(--gl);color:var(--g)}.prx-notyet{background:var(--wl);color:var(--w)}.prx-mark{background:var(--sa);color:var(--m)}
.prx-improve{display:inline-flex;align-items:center;gap:5px;font-size:12.5px;font-weight:600;background:var(--mint);color:var(--mintt);
  padding:5px 12px;border-radius:999px;margin-bottom:14px;animation:prxPop .45s .25s cubic-bezier(.3,1.5,.5,1) both}
.prx-btn{position:relative;overflow:hidden;width:100%;height:52px;border:0;border-radius:14px;cursor:pointer;
  display:flex;align-items:center;justify-content:center;gap:9px;font-size:1rem;font-weight:700;color:#fff;letter-spacing:.2px;
  background:linear-gradient(135deg,#6b46c1 0%,#7b57d6 50%,#906de0 100%);
  box-shadow:0 8px 20px rgba(107,70,193,.38),inset 0 1px 0 rgba(255,255,255,.25);
  transition:transform .15s ease,box-shadow .2s ease;animation:prxBtnIn .5s .2s both}
@keyframes prxBtnIn{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:none}}
.prx-btn::after{content:"";position:absolute;top:0;left:-60%;width:40%;height:100%;
  background:linear-gradient(100deg,transparent,rgba(255,255,255,.45),transparent);transform:skewX(-20deg);animation:prxShine 3.6s 1.2s ease-in-out infinite}
@keyframes prxShine{0%{left:-60%}35%,100%{left:130%}}
.prx-btn:hover{transform:translateY(-2px);box-shadow:0 12px 26px rgba(107,70,193,.45),inset 0 1px 0 rgba(255,255,255,.25)}
.prx-btn:active{transform:translateY(0) scale(.97);box-shadow:0 4px 12px rgba(107,70,193,.35)}
.prx-btn:focus-visible{outline:3px solid var(--soft);outline-offset:3px}
.prx-btn svg{transition:transform .5s ease}
.prx-btn:hover svg{transform:rotate(-180deg)}
.prx-btn[disabled]{opacity:.8;cursor:wait}
.prx-btn .ripple{position:absolute;border-radius:50%;background:rgba(255,255,255,.45);transform:scale(0);animation:prxRipple .6s ease-out forwards;pointer-events:none}
@keyframes prxRipple{to{transform:scale(4);opacity:0}}
.prx-meta{font-size:12px;color:var(--m);margin-top:8px}
.prx-panel{margin:14px 14px 0;background:var(--s);border:1px solid var(--br);border-radius:18px;padding:14px 14px 10px;animation:prxUp .55s .15s both}
.prx-h{font-size:.8rem;font-weight:600;color:var(--m);margin:0 0 10px;text-transform:uppercase;letter-spacing:.06em}
.prx-chart{height:132px;padding:20px 4px 0;border-bottom:1px solid var(--br)}
.prx-plot{position:relative;height:100%;display:flex;align-items:flex-end;justify-content:space-around;gap:8px}
.prx-passline{position:absolute;left:0;right:0;border-top:1.5px dashed var(--soft);pointer-events:none}
.prx-passline span{position:absolute;right:0;top:-17px;font-size:10.5px;color:var(--m);background:var(--s);padding:0 3px}
.prx-col{flex:1;max-width:48px;height:100%;display:flex;flex-direction:column;justify-content:flex-end;align-items:center}
.prx-bar{width:100%;border-radius:8px 8px 4px 4px;background:var(--lav);transform-origin:bottom;transform:scaleY(0);
  animation:prxGrow .8s cubic-bezier(.2,.8,.2,1) forwards;position:relative}
.prx-bar.latest{background:linear-gradient(180deg,#906de0,#6b46c1)}
.prx-bar b{position:absolute;top:-18px;left:50%;transform:translateX(-50%);font-size:11px;color:var(--t);white-space:nowrap}
@keyframes prxGrow{to{transform:scaleY(1)}}
.prx-xl{display:flex;justify-content:space-around;gap:8px;padding:5px 4px 0}
.prx-xl span{flex:1;max-width:48px;text-align:center;font-size:10.5px;color:var(--m)}
.prx-list{margin:14px 14px 0}
.prx-row{display:flex;align-items:center;gap:12px;padding:12px;margin-bottom:9px;background:var(--s);border:1px solid var(--br);
  border-radius:16px;text-decoration:none;color:var(--t);transition:transform .15s ease,border-color .2s ease,box-shadow .2s ease;
  animation:prxUp .45s both}
.prx-row:hover{transform:translateY(-2px);border-color:var(--pb);box-shadow:0 6px 16px rgba(107,70,193,.14)}
.prx-row:active{transform:scale(.98)}
.prx-row.latest{border-color:var(--pb)}
.prx-no{width:42px;height:42px;flex:none;border-radius:12px;display:grid;place-items:center;font-weight:700;font-size:.85rem;background:var(--sa);color:var(--m)}
.prx-row.latest .prx-no{background:var(--pale);color:var(--p)}
html[data-theme="dark"] .prx-row.latest .prx-no{background:var(--lav);color:var(--t)}
.prx-info{flex:1;min-width:0}
.prx-score{font-size:1.05rem;font-weight:700;display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.prx-tag{font-size:10px;font-weight:700;padding:2px 8px;border-radius:999px;letter-spacing:.04em}
.prx-tag.ok{background:var(--gl);color:var(--g)}.prx-tag.no{background:var(--rl);color:var(--r)}
.prx-latest{font-size:10px;font-weight:700;color:var(--p);letter-spacing:.05em}
.prx-date{font-size:.78rem;color:var(--m);margin-top:2px}
.prx-arrow{color:var(--m);flex:none;transition:transform .2s ease}
.prx-row:hover .prx-arrow{transform:translateX(3px);color:var(--p)}
@media (prefers-reduced-motion: reduce){
  .prx *,.prx *::before,.prx *::after{animation:none!important;transition:none!important}
  .prx-bar{transform:none}
}
`;

function esc(v) {
  return String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function reducedMotion() {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

/** Pull the numbers we need out of one attempt's stored result. */
function readAttempt(row) {
  const res = row.result || {};
  const rs = res.resultSettings || {};
  const pct = rs.scoreUnit === "%";
  const score = typeof res.finalScore === "number" ? res.finalScore : typeof res.marksScored === "number" ? res.marksScored : null;
  let max = typeof rs.maxScore === "number" ? rs.maxScore : typeof res.totalMarks === "number" ? res.totalMarks : null;
  if (pct) max = 100;
  let passing = typeof rs.passingScore === "number" && Number.isFinite(rs.passingScore) ? rs.passingScore : null;
  if (passing == null && !pct && typeof res.passMarks === "number") passing = res.passMarks;
  return {
    id: row.id,
    date: row.submitted_at,
    score,
    max,
    passing,
    pct,
    passed: typeof res.passed === "boolean" ? res.passed : null,
  };
}

function fmtNum(n) {
  if (n == null || !Number.isFinite(n)) return "—";
  return Number.isInteger(n) ? String(n) : (Math.round(n * 10) / 10).toString();
}

function fmtScore(a) {
  if (a.score == null) return "—";
  return a.pct ? `${Math.round(a.score)}%` : `${fmtNum(a.score)}${a.max ? ` / ${fmtNum(a.max)}` : ""}`;
}

function fmtDate(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  return (
    d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) +
    " · " +
    d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
  );
}

const ICON_REFRESH = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11A8.1 8.1 0 0 0 4.5 9M4 5v4h4"/><path d="M4 13a8.1 8.1 0 0 0 15.5 2m.5 4v-4h-4"/></svg>`;
const ICON_CHECK = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="vertical-align:-1px"><path d="M5 12l5 5L20 7"/></svg>`;
const ICON_TREND = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 17l6-6 4 4 8-8"/><path d="M14 7h7v7"/></svg>`;
const ICON_CHEVRON = `<svg class="prx-arrow" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>`;

export function renderPastResults({ attempts, test, onRetake }) {
  if (!document.getElementById(STYLE_ID)) {
    const st = document.createElement("style");
    st.id = STYLE_ID;
    st.textContent = CSS;
    document.head.appendChild(st);
  }

  const newestFirst = attempts.map(readAttempt);
  const chrono = [...newestFirst].reverse(); // oldest → newest, numbered #1…
  const numberOf = new Map(chrono.map((a, i) => [a.id, i + 1]));
  const latest = newestFirst[0];
  const scored = newestFirst.filter((a) => a.score != null);
  const best = scored.reduce((b, a) => (b == null || a.score > b.score ? a : b), null) || latest;
  const unitPct = latest.pct;
  const max = best.max || latest.max || 100;
  const passing = latest.passing ?? best.passing;
  const anyPassed = newestFirst.some((a) => a.passed === true);
  const allKnownFailed = !anyPassed && newestFirst.some((a) => a.passed === false);
  const first = chrono.find((a) => a.score != null);
  const gain = first && latest.score != null && first.id !== latest.id ? latest.score - first.score : 0;

  const title = attempts[0]?.result?.testTitle || test?.title || "Mock Test";
  const category = test?.category || attempts[0]?.result?.category || "";
  const total = newestFirst.length;
  const metaParts = [
    "New attempt",
    test ? (test.noTimeLimit ? "No time limit" : `${test.durationMinutes} min`) : null,
    test?.totalQuestions ? `${test.totalQuestions} questions` : null,
  ].filter(Boolean);

  // Ring geometry
  const R = 56;
  const C = 2 * Math.PI * R;
  const frac = Math.max(0, Math.min(1, (best.score ?? 0) / max));
  const passFrac = passing != null ? Math.max(0, Math.min(1, passing / max)) : null;

  // Chart: last 8 attempts, oldest → newest, only when there are 2+
  const chartItems = chrono.filter((a) => a.score != null).slice(-8);
  const showChart = chartItems.length >= 2;

  const root = document.createElement("div");
  root.className = "prx";
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-modal", "true");
  root.setAttribute("aria-label", `${title} — your results`);
  root.innerHTML = `
  <div class="prx-wrap">
    <header class="prx-hero">
      ${category ? `<span class="prx-chip-top">${esc(category)}</span>` : ""}
      <h1 class="prx-title">${esc(title)}</h1>
      <div class="prx-sub">You have completed this test · ${total} attempt${total > 1 ? "s" : ""}</div>
      <svg class="prx-waves" viewBox="0 0 1200 80" preserveAspectRatio="none" aria-hidden="true">
        <path class="prx-w1" fill="rgba(144,109,224,.55)" d="M0 30 C150 70 300 70 450 40 C600 10 750 10 900 40 C1050 70 1200 70 1200 30 L1200 80 L0 80Z M1200 30 C1350 70 1500 70 1650 40 C1800 10 1950 10 2100 40 C2250 70 2400 70 2400 30 L2400 80 L1200 80Z"/>
        <path class="prx-w2" fill="rgba(199,177,243,.6)" d="M0 50 C200 80 400 75 600 52 C800 30 1000 35 1200 50 L1200 80 L0 80Z M1200 50 C1400 80 1600 75 1800 52 C2000 30 2200 35 2400 50 L2400 80 L1200 80Z"/>
        <path fill="var(--bg)" d="M0 64 C300 82 600 80 900 66 C1050 60 1150 62 1200 66 L1200 80 L0 80Z M1200 66 C1500 82 1800 80 2100 66 C2250 60 2350 62 2400 66 L2400 80 L1200 80Z"/>
      </svg>
    </header>

    <section class="prx-card">
      <svg class="prx-ring" width="140" height="140" viewBox="0 0 140 140" role="img"
        aria-label="Best score ${esc(fmtScore(best))}${passing != null ? `, pass mark ${esc(fmtNum(passing))}${unitPct ? "%" : ""}` : ""}">
        <defs><linearGradient id="prxRingGrad" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#906de0"/><stop offset="1" stop-color="#6b46c1"/></linearGradient></defs>
        <circle cx="70" cy="70" r="${R}" fill="none" stroke="var(--track)" stroke-width="13"/>
        <circle class="arc" cx="70" cy="70" r="${R}" fill="none" stroke="url(#prxRingGrad)" stroke-width="13" stroke-linecap="round"
          stroke-dasharray="${C.toFixed(2)}" stroke-dashoffset="${C.toFixed(2)}" transform="rotate(-90 70 70)"/>
        ${passFrac != null ? `<line x1="70" y1="7" x2="70" y2="21" stroke="var(--deep)" stroke-width="3" stroke-linecap="round" transform="rotate(${(passFrac * 360).toFixed(1)} 70 70)"/>` : ""}
        <text class="prx-num" x="70" y="${!unitPct && max ? 66 : 72}" text-anchor="middle" dominant-baseline="middle">${unitPct ? "0%" : "0"}</text>
        <text class="prx-lbl" x="70" y="${!unitPct && max ? 92 : 96}" text-anchor="middle">Best score</text>
        ${!unitPct && max ? `<text class="prx-lbl" x="70" y="106" text-anchor="middle">out of ${esc(fmtNum(max))}</text>` : ""}
      </svg>
      <div class="prx-chips">
        ${anyPassed ? `<span class="prx-chip prx-pass">${ICON_CHECK} Passed</span>` : allKnownFailed ? `<span class="prx-chip prx-notyet">Not passed yet</span>` : ""}
        ${passing != null ? `<span class="prx-chip prx-mark">Pass mark ${esc(fmtNum(passing))}${unitPct ? "%" : ""}</span>` : ""}
      </div>
      ${gain > 0 ? `<div class="prx-improve">${ICON_TREND} +${esc(fmtNum(Math.round(gain * 10) / 10))}${unitPct ? "%" : " points"} since your first try</div>` : ""}
      <button type="button" class="prx-btn" id="prxRetakeBtn">${ICON_REFRESH}<span>Take test again</span></button>
      <div class="prx-meta">${esc(metaParts.join(" · "))}</div>
    </section>

    ${
      showChart
        ? `<section class="prx-panel" aria-label="Your scores">
      <p class="prx-h">Your scores</p>
      <div class="prx-chart"><div class="prx-plot">
        ${passFrac != null ? `<div class="prx-passline" style="bottom:${(passFrac * 100).toFixed(1)}%"><span>Pass ${esc(fmtNum(passing))}${unitPct ? "%" : ""}</span></div>` : ""}
        ${chartItems
          .map((a, i) => {
            const h = Math.max(4, Math.min(100, (a.score / (a.max || max)) * 100));
            const isLatest = a.id === latest.id;
            return `<div class="prx-col"><div class="prx-bar${isLatest ? " latest" : ""}" style="height:${h.toFixed(1)}%;animation-delay:${(0.35 + i * 0.09).toFixed(2)}s"><b>${esc(a.pct ? Math.round(a.score) + "%" : fmtNum(a.score))}</b></div></div>`;
          })
          .join("")}
      </div></div>
      <div class="prx-xl">${chartItems.map((a) => `<span>#${numberOf.get(a.id)}</span>`).join("")}</div>
    </section>`
        : ""
    }

    <section class="prx-list" aria-label="All attempts">
      <p class="prx-h" style="margin-left:2px">All attempts</p>
      ${newestFirst
        .map((a, i) => {
          const isLatest = i === 0;
          const tag = a.passed === true ? `<span class="prx-tag ok">PASS</span>` : a.passed === false ? `<span class="prx-tag no">FAIL</span>` : "";
          return `<a class="prx-row${isLatest ? " latest" : ""}" href="result.html?attemptId=${encodeURIComponent(a.id)}" style="animation-delay:${(0.3 + Math.min(i, 8) * 0.07).toFixed(2)}s">
            <span class="prx-no">#${numberOf.get(a.id)}</span>
            <span class="prx-info">
              <span class="prx-score">${esc(fmtScore(a))} ${tag} ${isLatest ? `<span class="prx-latest">LATEST</span>` : ""}</span>
              <span class="prx-date" style="display:block">${esc(fmtDate(a.date))}</span>
            </span>
            ${ICON_CHEVRON}
          </a>`;
        })
        .join("")}
    </section>
  </div>`;

  document.body.appendChild(root);
  document.body.style.overflow = "hidden";

  // Ring fill + count-up
  const arc = root.querySelector(".arc");
  const num = root.querySelector(".prx-num");
  const target = best.score ?? 0;
  const finalText = unitPct ? `${Math.round(target)}%` : fmtNum(target);
  if (reducedMotion()) {
    arc.style.strokeDashoffset = (C * (1 - frac)).toFixed(2);
    num.textContent = finalText;
  } else {
    requestAnimationFrame(() =>
      requestAnimationFrame(() => { arc.style.strokeDashoffset = (C * (1 - frac)).toFixed(2); })
    );
    const start = performance.now();
    const dur = 1300;
    const tick = (now) => {
      const p = Math.min(1, (now - start) / dur);
      const eased = 1 - Math.pow(1 - p, 3);
      const v = target * eased;
      num.textContent = p < 1 ? (unitPct ? `${Math.round(v)}%` : fmtNum(Math.round(v))) : finalText;
      if (p < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  // Button: ripple + retake
  const btn = root.querySelector("#prxRetakeBtn");
  btn.addEventListener("click", (e) => {
    if (!reducedMotion()) {
      const rect = btn.getBoundingClientRect();
      const size = Math.max(rect.width, rect.height);
      const rp = document.createElement("span");
      rp.className = "ripple";
      rp.style.cssText = `width:${size}px;height:${size}px;left:${(e.clientX || rect.left + rect.width / 2) - rect.left - size / 2}px;top:${(e.clientY || rect.top + rect.height / 2) - rect.top - size / 2}px`;
      btn.appendChild(rp);
    }
    btn.disabled = true;
    btn.querySelector("span").textContent = "Starting…";
    setTimeout(() => onRetake?.(), reducedMotion() ? 0 : 260);
  });
  return root;
}
