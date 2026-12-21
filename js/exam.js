/**
 * exam.js
 * Controller for exam.html. Navigation now moves between GROUPS (test.pages),
 * not individual questions — each group can render 1-5 questions sharing a
 * passage/conversation/image/audio. The palette still lists every question
 * individually (via test.questionIndex) and jumping to one switches to its
 * group's page, then scrolls to that question's anchor within it.
 */
import { loadTest, findQuestionLocation } from "./loader.js?v=9";
import { ExamTimer, getTimerState, formatTime } from "./timer.js?v=5";
import { renderPalette, updatePaletteState, computeSummary, computeGroupCompletion } from "./palette.js?v=3";
import { bindArrowKeyNavigation, resolveJumpQuestionId, bindSwipeToClose } from "./navigation.js?v=3";
import { saveSession, loadSession, clearSession, saveResult, startOrResumeAttempt, startFreshAttempt, submitAttemptServerSide } from "./storage.js?v=10";
import { requireAuth } from "./auth.js?v=6";
import { hidePageLoader, initThemeToggle, debounce } from "./utils.js?v=6";
import { buildSharedBlock, buildQuestionBlock } from "./groupRenderer.js?v=10";
import { showSubmitProgress } from "./submitProgress.js?v=1";

import {
  lockdownInputSurface,
  blockKeyboardShortcuts,
  initFullscreenGuard,
  startDevToolsHeuristic,
  initVisibilityGuard,
} from "./security.js?v=5";

const els = {
  examTestTitle: document.getElementById("examTestTitle"),
  examModeIndicator: document.getElementById("examModeIndicator"),
  examStartNoticeModal: document.getElementById("examStartNoticeModal"),
  examStartNoticeList: document.getElementById("examStartNoticeList"),
  startExamBtn: document.getElementById("startExamBtn"),
  startExamError: document.getElementById("startExamError"),
  fullscreenLockModal: document.getElementById("fullscreenLockModal"),
  fullscreenLockError: document.getElementById("fullscreenLockError"),
  fullscreenLockBtn: document.getElementById("fullscreenLockBtn"),
  mobileGateOverlay: document.getElementById("mobileGateOverlay"),
  mobileGateTitle: document.getElementById("mobileGateTitle"),
  mobileGateText: document.getElementById("mobileGateText"),
  resumeChoiceModal: document.getElementById("resumeChoiceModal"),
  resumeChoiceError: document.getElementById("resumeChoiceError"),
  resumeChoiceStartFreshBtn: document.getElementById("resumeChoiceStartFreshBtn"),
  resumeChoiceResumeBtn: document.getElementById("resumeChoiceResumeBtn"),
  securityToastContainer: document.getElementById("securityToastContainer"),
  adminTestModeBanner: document.getElementById("adminTestModeBanner"),
  examProgressText: document.getElementById("examProgressText"),
  progressBarFill: document.getElementById("progressBarFill"),
  timerDisplay: document.getElementById("timerDisplay"),
  timerText: document.getElementById("timerText"),
  bottomTimerDisplay: document.getElementById("bottomTimerDisplay"),
  bottomTimerText: document.getElementById("bottomTimerText"),
  examDarkModeToggle: document.getElementById("examDarkModeToggle"),

  sectionBanner: document.getElementById("sectionBanner"),
  sectionBannerIndex: document.getElementById("sectionBannerIndex"),
  sectionBannerTitle: document.getElementById("sectionBannerTitle"),
  examSectionProgress: document.getElementById("examSectionProgress"),

  groupContent: document.getElementById("groupContent"),

  prevBtn: document.getElementById("prevBtn"),
  nextBtn: document.getElementById("nextBtn"),
  nextBtnLabel: document.getElementById("nextBtnLabel"),

  paletteToggleBtn: document.getElementById("paletteToggleBtn"),
  sheetBackdrop: document.getElementById("sheetBackdrop"),
  paletteSheet: document.getElementById("paletteSheet"),
  sheetDragHandle: document.getElementById("sheetDragHandle"),
  paletteGrid: document.getElementById("paletteGrid"),
  questionSearchInput: document.getElementById("questionSearchInput"),
  summaryAnswered: document.getElementById("summaryAnswered"),
  summaryUnanswered: document.getElementById("summaryUnanswered"),
  summaryBookmarked: document.getElementById("summaryBookmarked"),

  submitConfirmModal: document.getElementById("submitConfirmModal"),
  submitFailedModal: document.getElementById("submitFailedModal"),
  submitFailedMessage: document.getElementById("submitFailedMessage"),
  retrySubmitBtn: document.getElementById("retrySubmitBtn"),
  confirmAnswered: document.getElementById("confirmAnswered"),
  confirmUnanswered: document.getElementById("confirmUnanswered"),
  confirmBookmarked: document.getElementById("confirmBookmarked"),
  requiredWarning: document.getElementById("requiredWarning"),
  requiredWarningList: document.getElementById("requiredWarningList"),
  cancelSubmitBtn: document.getElementById("cancelSubmitBtn"),
  confirmSubmitBtn: document.getElementById("confirmSubmitBtn"),

  sectionCompleteModal: document.getElementById("sectionCompleteModal"),
  sectionCompleteName: document.getElementById("sectionCompleteName"),
  stayInSectionBtn: document.getElementById("stayInSectionBtn"),
  continueToNextSectionBtn: document.getElementById("continueToNextSectionBtn"),

  sectionTransitionOverlay: document.getElementById("sectionTransitionOverlay"),
  sectionTransitionFromName: document.getElementById("sectionTransitionFromName"),
  sectionTransitionLabel: document.getElementById("sectionTransitionLabel"),
  sectionTransitionArrowRow: document.getElementById("sectionTransitionArrowRow"),
  sectionTransitionToName: document.getElementById("sectionTransitionToName"),

  devtoolsWarningModal: document.getElementById("devtoolsWarningModal"),
  devtoolsWarningText: document.getElementById("devtoolsWarningText"),
  devtoolsWarningDismissBtn: document.getElementById("devtoolsWarningDismissBtn"),
  visibilityWarningModal: document.getElementById("visibilityWarningModal"),
  visibilityWarningText: document.getElementById("visibilityWarningText"),
  visibilityWarningDismissBtn: document.getElementById("visibilityWarningDismissBtn"),
};

let test = null;
let state = {
  studentName: "",
  currentPageIndex: 0,
  currentSectionIndex: 0,
  completedSections: [],
  securityEvents: [], // [{type, timestamp}] — see logSecurityEvent // section indices the user has permanently finished, in order — always [0..currentSectionIndex-1] since sections must complete strictly in order, but stored explicitly (not derived) per spec
  answers: {}, // questionId -> selected option string
  bookmarks: [], // questionId[]
  visited: [], // questionId[]
  startedAt: null,
  remainingSeconds: 0,
  attemptId: null, // Supabase test_attempts row id, set once startOrResumeAttempt() resolves
};
let timer = null;
let fullscreenGuard = null;
/** The ONE state guard for the mid-exam fullscreen lock — every exam
 * action that can change exam state checks this, not document.
 * fullscreenElement directly, so there's a single source of truth
 * rather than each call site re-deriving it. */
let isFullscreenLocked = false;
let pendingFullscreenConfirmedCallback = null;
/** True from the moment fullscreen is first confirmed (armFullscreenLock)
 * until the page is torn down — lets reconcileExamLifecycle() below no-op
 * safely if a lifecycle event fires before the exam has actually started
 * (e.g. during the pre-start gate itself). */
let examIsActive = false;
let isViewportBlocked = false;
const examContentZoom = initExamContentZoom(els.groupContent);
let lastRenderedSectionIndex = -1;
let backButtonTrapActive = false;
let pendingRetryIsAutoSubmit = false; // set by showSubmitFailedModal(), read by the retry button's handler
let allowUnload = false; // set true only right before an intentional post-finish navigation — see the beforeunload handler at the bottom of this file
const autoSaveScheduled = debounce(persistSession, 400);

function escapeHtmlText(v) {
  return String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

/**
 * Shared-link visitors who already completed this test see their past
 * results (with View result / Take test again) instead of a new exam.
 * Returns true when the screen was shown. Any lookup error → false, so
 * the normal exam start runs exactly as before.
 */
async function showPastResultsIfDone(profile, testId) {
  let rows = [];
  try {
    const { supabase } = await import("./supabaseClient.js?v=1");
    const { data, error } = await supabase
      .from("test_attempts")
      .select("id, status, submitted_at, result")
      .eq("user_id", profile.id)
      .eq("test_id", testId)
      .eq("is_admin_preview", false)
      .order("started_at", { ascending: false });
    if (error) throw error;
    rows = data || [];
  } catch (err) {
    console.warn("Past-results lookup failed — starting the exam normally", err);
    return false;
  }
  // Only the LATEST attempt decides: if it is still open, the normal
  // resume flow handles it. Older unfinished attempts (e.g. left behind
  // by "Start from Beginning", or a test opened and closed before a later
  // finished attempt) must not hide the student's results.
  const latest = rows[0];
  if (!latest || latest.status !== "submitted") return false;
  const done = rows.filter((r) => r.status === "submitted");

  const scoreText = (r) => {
    const res = r.result || {};
    const rs = res.resultSettings || {};
    const score = typeof res.finalScore === "number" ? res.finalScore : res.marksScored;
    if (score == null) return "—";
    if (rs.scoreUnit === "%") return `${score}%`;
    const max = typeof rs.maxScore === "number" ? rs.maxScore : res.totalMarks;
    return max != null ? `${score} / ${max}` : String(score);
  };
  const dateText = (iso) => {
    if (!iso) return "—";
    const d = new Date(iso);
    return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) +
      " · " + d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  };
  const title = done[0].result?.testTitle || test?.title || "Mock Test";
  const total = done.length;

  const wrap = document.createElement("div");
  wrap.className = "past-results-screen";
  wrap.innerHTML = `
    <style>
      .past-results-screen{position:fixed;inset:0;z-index:9999;overflow:auto;background:var(--color-bg,#f4f6fb);
        display:flex;justify-content:center;padding:28px 14px;font-family:inherit;color:var(--color-text,#111827)}
      .pr-card{width:100%;max-width:520px;align-self:flex-start;background:var(--color-surface,#fff);border-radius:18px;
        box-shadow:0 8px 30px rgba(15,23,42,.10);padding:26px 20px;animation:prIn .35s ease-out}
      @keyframes prIn{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:none}}
      .pr-icon{width:56px;height:56px;border-radius:50%;margin:0 auto 12px;display:grid;place-items:center;
        background:#dcfce7;color:#16a34a;font-size:28px;font-weight:700}
      .pr-card h1{font-size:1.25rem;text-align:center;margin:0 0 4px}
      .pr-sub{text-align:center;color:var(--color-text-muted,#6b7280);margin:0 0 18px;font-size:.95rem}
      .pr-row{display:flex;align-items:center;gap:12px;padding:12px;border:1px solid var(--color-border,#e5e7eb);
        border-radius:12px;margin-bottom:10px}
      .pr-row .pr-info{flex:1;min-width:0}
      .pr-score{font-weight:700;font-size:1.05rem}
      .pr-date{color:var(--color-text-muted,#6b7280);font-size:.82rem}
      .pr-tag{font-size:.75rem;font-weight:700;padding:3px 8px;border-radius:999px;margin-left:6px}
      .pr-pass{background:#dcfce7;color:#15803d}.pr-fail{background:#fee2e2;color:#b91c1c}
      .pr-btn{display:inline-block;padding:9px 14px;border-radius:10px;text-decoration:none;font-weight:600;
        font-size:.9rem;border:0;cursor:pointer;white-space:nowrap}
      .pr-view{background:#e0e7ff;color:#3730a3}
      .pr-main{display:block;width:100%;margin-top:14px;padding:13px;background:#2563eb;color:#fff;font-size:1rem}
      .pr-latest{font-size:.72rem;color:#2563eb;font-weight:700;text-transform:uppercase;letter-spacing:.04em}
    </style>
    <div class="pr-card">
      <div class="pr-icon">✓</div>
      <h1>${escapeHtmlText(title)}</h1>
      <p class="pr-sub">You have already completed this test${total > 1 ? ` ${total} times` : ""}.</p>
      ${done.map((r, i) => `
        <div class="pr-row">
          <div class="pr-info">
            ${i === 0 ? `<div class="pr-latest">Latest</div>` : ""}
            <div class="pr-score">${escapeHtmlText(scoreText(r))}${
              typeof r.result?.passed === "boolean"
                ? `<span class="pr-tag ${r.result.passed ? "pr-pass" : "pr-fail"}">${r.result.passed ? "PASS" : "FAIL"}</span>`
                : ""}</div>
            <div class="pr-date">${escapeHtmlText(dateText(r.submitted_at))}</div>
          </div>
          <a class="pr-btn pr-view" href="result.html?attemptId=${encodeURIComponent(r.id)}">View result</a>
        </div>`).join("")}
      <button type="button" class="pr-btn pr-main" id="prRetakeBtn">Take test again</button>
    </div>`;
  document.body.appendChild(wrap);
  wrap.querySelector("#prRetakeBtn").addEventListener("click", () => {
    clearSession();
    const url = new URL(window.location.href);
    url.searchParams.set("retake", "1");
    window.location.href = url.pathname.split("/").pop() + url.search;
  });
  hidePageLoader();
  return true;
}

async function init() {
  initThemeToggle(els.examDarkModeToggle);
  const params = new URLSearchParams(window.location.search);
  const isDraftPreview = params.get("adminPreview") === "1"; // local unsaved draft, via editor.js's "Test as User"
  const isLivePreview = params.get("preview") === "1"; // a real, already-published/draft Supabase test, via admin/tests.html's "Preview"
  const previewAsEmail = params.get("previewAs"); // display-only — see admin/js/tests.js; never changes what data loads or who an attempt is recorded under
  const isAnyAdminPreview = isDraftPreview || isLivePreview;

  els.adminTestModeBanner.hidden = !isAnyAdminPreview;
  if (isAnyAdminPreview) {
    els.adminTestModeBanner.textContent = previewAsEmail
      ? `ADMIN PREVIEW — viewing as ${previewAsEmail} (this attempt is still recorded under YOUR admin account, not theirs)`
      : "ADMIN PREVIEW — this attempt is not saved as a real student result";
  }

  // Local-draft preview reads from localStorage (see loader.js) and was
  // never gated by real login (it predates Supabase entirely — see the
  // project's continuation doc). Live preview of a real Supabase test
  // DOES require a real admin session — RLS's is_admin() is what lets
  // an admin load a draft/unpublished test that ordinary RLS would
  // otherwise hide, so there's no separate "is this person an admin"
  // check needed here beyond the normal signed-in check.
  const profile = isDraftPreview ? null : await requireAuth();
  if (!isDraftPreview && !profile) return; // requireAuth() already redirected

  const testId = params.get("testId");

  try {
    try {
      test = await loadTest(testId);
    } catch (firstErr) {
      // Right after Google sign-in the new session can take a moment to
      // settle — try once more before showing an error.
      console.warn("Test load failed, retrying once", firstErr);
      await new Promise((r) => setTimeout(r, 1200));
      test = await loadTest(testId);
    }
  } catch (err) {
    console.error(err);
    const who = profile?.email ? ` (signed in as <b>${escapeHtmlText(profile.email)}</b>)` : "";
    els.groupContent.innerHTML = `<div style="text-align:center;padding:40px 16px;">
      <p style="font-size:1.1rem;font-weight:600;margin-bottom:8px;">This test can't be opened.</p>
      <p style="margin-bottom:6px;">Your account${who} may not have access to this test yet, or the test is not published.</p>
      <p style="margin-bottom:18px;">Please ask your teacher to give you access, then open the link again.</p>
      <a href="index.html" style="display:inline-block;padding:10px 18px;border-radius:10px;background:#2563eb;color:#fff;text-decoration:none;">Go to Dashboard</a>
    </div>`;
    hidePageLoader();
    return;
  }

  // Awaited (not fire-and-forget) specifically so we know BEFORE
  // deciding whether to trust any local session: `resumed: true` means
  // a real, still-open attempt exists server-side; `resumed: false`
  // means this is a genuinely fresh start (first attempt, OR the
  // previous one was already submitted) — see storage.js's updated
  // startOrResumeAttempt() doc-comment. This is what makes clicking a
  // shared/direct exam link always start at question 1 on a retry,
  // instead of silently resuming stale localStorage progress from a
  // completed or long-abandoned attempt.
  // Opened from a shared link (?from=share) by a student who has already
  // finished this test and has nothing in progress → show their past
  // results instead of starting a new attempt. "Take test again" reloads
  // with &retake=1, which skips this check.
  if (profile && !isAnyAdminPreview && params.get("from") === "share" && params.get("retake") !== "1") {
    const shown = await showPastResultsIfDone(profile, testId);
    if (shown) return;
  }

  let attemptResumed = false;
  if (profile) {
    // testId here is the URL param (the REAL Supabase UUID) — NOT
    // test.id, which is content.id, embedded at publish time from the
    // local editor draft's own id and never a valid UUID (see
    // export.js). Passing test.id here was a real bug fixed in an
    // earlier session; kept as testId deliberately.
    const attempt = await startOrResumeAttempt(profile.id, testId, { isAdminPreview: isAnyAdminPreview });
    state.attemptId = attempt.id;
    attemptResumed = attempt.resumed;
  }

  const existingSession = loadSession();
  // Draft preview has no server-side attempt concept at all (never
  // touches Supabase) — local-session resume there is unchanged, purely
  // based on whether a matching local draft session exists, which is
  // genuinely useful for an admin iterating on their own draft.
  const canResume = isDraftPreview
    ? existingSession && existingSession.testId === test.id
    : attemptResumed && existingSession && existingSession.testId === test.id;

  if (canResume) {
    // Wait for an explicit choice before touching any state, session, or
    // exam rendering at all — clicking Question 1 into view and then
    // silently replacing it with the resumed question is exactly what
    // this spec asked NOT to do. Either button below is what actually
    // finishes initialization; nothing here does.
    els.resumeChoiceResumeBtn.addEventListener("click", () => {
      els.resumeChoiceModal.close();
      hydrateFromSession(existingSession);
      finishInitAndRenderExam(true);
    });
    els.resumeChoiceStartFreshBtn.addEventListener("click", () =>
      handleStartFreshChoice(profile, testId, isAnyAdminPreview, previewAsEmail)
    );
    els.resumeChoiceModal.addEventListener("cancel", (e) => e.preventDefault());
    els.resumeChoiceModal.showModal();
    hidePageLoader();
    return;
  }

  clearSession(); // discard any stale/unrelated local session — this is a fresh attempt, always start at question 1
  state.studentName = previewAsEmail || profile?.display_name || profile?.email || "Admin Preview";
  state.startedAt = Date.now();
  state.remainingSeconds = test.noTimeLimit ? Number.MAX_SAFE_INTEGER : test.durationMinutes * 60;
  state.currentPageIndex = sectionPageRange(0).first;
  persistSession();

  finishInitAndRenderExam(false);
}

/**
 * The one place that actually renders the exam and decides how it
 * begins — called either immediately (no resumable attempt existed) or
 * from one of the resume-choice modal's two button handlers. Both paths
 * funnel through here so there is exactly one render/start sequence,
 * not two copies that could drift apart.
 * @param {boolean} isResume - true only when continuing an existing
 * attempt (via the resume choice, or the pre-existing non-prompted
 * resume path for e.g. a same-page refresh — see below). Controls
 * whether the exam-start notice/fullscreen-gate is shown at all, and
 * whether the timer is (re)started here.
 */
function finishInitAndRenderExam(isResume) {
  els.examTestTitle.textContent = test.title;
  renderSectionProgress();
  renderPalette(els.paletteGrid, currentSectionQuestionIndex(), jumpToQuestionId);
  renderPage(state.currentPageIndex);
  refreshPaletteAndSummary();
  bindEvents();
  hidePageLoader();

  // A fresh start shows the security notice first — resuming skips it,
  // since the student already acknowledged it once for this attempt and
  // re-showing it mid-exam would just be friction with no informational
  // value. Either way, proceedToExamStart() decides FIRST whether the
  // viewport is even valid — see its own comment.
  proceedToExamStart(isResume);
}

/**
 * "Start from Beginning" — genuinely starts a new attempt rather than
 * just resetting local UI state and leaving the old attempt ID/session
 * attached (which would silently resurface on the next resume check).
 * See storage.js's startFreshAttempt() doc-comment for why no database
 * schema/trigger change was needed to make the old attempt stop being
 * the resume target. Keeps the old (still in_progress, untouched)
 * attempt fully intact if this fails partway — nothing is torn down
 * until the new attempt is safely established.
 */
async function handleStartFreshChoice(profile, testId, isAnyAdminPreview, previewAsEmail) {
  els.resumeChoiceStartFreshBtn.disabled = true;
  els.resumeChoiceResumeBtn.disabled = true;
  els.resumeChoiceError.hidden = true;
  try {
    if (profile) {
      const attempt = await startFreshAttempt(profile.id, testId, { isAdminPreview: isAnyAdminPreview });
      if (!attempt.id) throw new Error("startFreshAttempt did not return an attempt id");
      state.attemptId = attempt.id;
    }
    clearSession();
    state.studentName = previewAsEmail || profile?.display_name || profile?.email || "Admin Preview";
    state.startedAt = Date.now();
    state.remainingSeconds = test.noTimeLimit ? Number.MAX_SAFE_INTEGER : test.durationMinutes * 60;
    state.currentPageIndex = sectionPageRange(0).first;
    persistSession();
    els.resumeChoiceModal.close();
    finishInitAndRenderExam(false);
  } catch (err) {
    // Keep the old attempt/modal exactly as they were — never leave the
    // student stuck between two half-created states.
    console.error("exam.handleStartFreshChoice failed — the existing unfinished attempt is untouched", err);
    els.resumeChoiceError.hidden = false;
    els.resumeChoiceStartFreshBtn.disabled = false;
    els.resumeChoiceResumeBtn.disabled = false;
  }
}

/**
 * @param {boolean} isInitialStart - true only for the very first "Start
 * Exam" click (never for a resume) — the resume path above already
 * started its own timer, unchanged, before this is ever called, and
 * this function must never start a second one.
 *
 * Previously gated on an admin-configurable "require fullscreen"
 * setting before starting the timer (a whole separate dialog flow —
 * see git history if that's ever needed again). Removed entirely, on
 * explicit request: Android/Chrome/Firefox ignore the viewport meta's
 * zoom settings for the whole duration the Fullscreen API is active,
 * which made native pinch-zoom impossible during any fullscreen-
 * enforced exam — the fix is to never enter fullscreen in the first
 * place, not to build a replacement zoom system for inside it.
 */
function beginSecuredExam() {
  initSecurity();
  initBackButtonTrap();
}

/** True only when this test's admin-configured security settings actually require fullscreen AND the browser genuinely supports the Fullscreen API — a student on a browser/embedded webview without it is never permanently blocked by a requirement it has no way to satisfy. */
function fullscreenIsRequired() {
  return !!test.securitySettings?.requestFullscreen && document.fullscreenEnabled !== false && typeof document.documentElement.requestFullscreen === "function";
}

/**
 * Attempts requestFullscreen() and then re-checks document.fullscreenElement
 * directly rather than trusting the promise alone — a resolved promise
 * doesn't always mean fullscreen is actually active on every browser,
 * and a rejected one is the normal, expected outcome when the user
 * declines/cancels. Must always be called from inside a real click
 * handler (browsers silently deny a request made otherwise).
 */
async function requestFullscreenAndVerify() {
  if (typeof document.documentElement.requestFullscreen !== "function") return false;
  try {
    await document.documentElement.requestFullscreen();
  } catch {
    // Rejected/cancelled — expected, not an error to surface; fall
    // through to the reality-check below.
  }
  return !!document.fullscreenElement;
}

/**
 * The single fullscreenchange listener for the whole exam, armed
 * exactly once (guarded below) right after the FIRST successful
 * fullscreen confirmation — never re-armed on a later resume/re-entry,
 * so there is one listener for the entire page lifetime, not one per
 * lock/unlock cycle.
 */
/**
 * Two-finger pinch-to-zoom for the exam content ONLY (see
 * .exam-zoom-content in css/exam.css for why this exists at all —
 * Android Chrome/Edge/Firefox ignore native viewport zoom for the
 * entire time the exam is in mandatory fullscreen). Built on Pointer
 * Events rather than raw touch events so it works uniformly across
 * touch/pen without a separate code path.
 *
 * enable()/disable() are called from the fullscreen lock/unlock
 * transitions below — the gesture is only ever actually listening
 * while the exam is genuinely in fullscreen and unlocked, so it never
 * competes with native browser zoom outside fullscreen (where zoom
 * already works normally and needs no help) and never fires while the
 * fullscreen-lock overlay is covering the content anyway.
 *
 * Deliberately scoped to `target` alone: preventDefault() is only ever
 * called on this element's own pointermove, and only once a genuine
 * second finger is actually down — one-finger scroll/tap and every
 * other element on the page (bottom nav, header, the lock modal) are
 * never touched by this listener at all.
 */
function initExamContentZoom(target) {
  const MIN_SCALE = 1; // never shrink below natural size — nothing to gain from that for reading exam content
  const MAX_SCALE = 2.5;
  const pointers = new Map(); // pointerId -> {x, y}
  let scale = 1;
  let startDistance = 0;
  let startScale = 1;
  let enabled = false;

  function distanceBetween(a, b) {
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  function beginPinch() {
    const [a, b] = [...pointers.values()];
    startDistance = distanceBetween(a, b);
    startScale = scale;
    // Anchor the CURRENT pinch's zoom-in/out around this gesture's own
    // midpoint, in the target's own local (untransformed) coordinate
    // space — converted via getBoundingClientRect(), which already
    // reflects whatever scale is currently applied. Deliberately not
    // compounded/tracked across separate pinch gestures (see the CSS
    // comment) — simpler and robust for the actual one-pinch-at-a-time
    // way this is used, at the cost of a small, harmless visual
    // "recenter" if a later pinch starts from a different point.
    const rect = target.getBoundingClientRect();
    const midX = (a.x + b.x) / 2;
    const midY = (a.y + b.y) / 2;
    const originXPct = rect.width > 0 ? ((midX - rect.left) / rect.width) * 100 : 50;
    const originYPct = rect.height > 0 ? ((midY - rect.top) / rect.height) * 100 : 50;
    target.style.transformOrigin = `${originXPct}% ${originYPct}%`;
  }

  function applyScale() {
    target.style.transform = scale === 1 ? "" : `scale(${scale})`;
  }

  function onPointerDown(e) {
    if (!enabled || e.pointerType !== "touch") return; // mouse/pen wheel-zoom is a different, already-working gesture outside this fullscreen-only concern
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) beginPinch();
  }

  function onPointerMove(e) {
    if (!enabled || !pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size !== 2) return;
    // Only ever preventDefault() here, only once a real second finger
    // is down on THIS element — never globally, never on one-finger
    // touchmove (that stays completely untouched, so normal scrolling
    // and tapping answer options work exactly as before).
    e.preventDefault();
    const [a, b] = [...pointers.values()];
    const dist = distanceBetween(a, b);
    if (startDistance > 0) {
      scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, startScale * (dist / startDistance)));
      applyScale();
    }
  }

  function onPointerEnd(e) {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) startDistance = 0;
  }

  target.addEventListener("pointerdown", onPointerDown);
  target.addEventListener("pointermove", onPointerMove);
  target.addEventListener("pointerup", onPointerEnd);
  target.addEventListener("pointercancel", onPointerEnd);

  return {
    enable() { enabled = true; },
    // Stops tracking new gestures immediately but deliberately leaves
    // whatever scale is currently applied untouched — the fullscreen-
    // lock overlay covers the content anyway, and there's no reason to
    // snap the student's chosen zoom level back to 100% just because
    // fullscreen was briefly lost.
    disable() {
      enabled = false;
      pointers.clear();
      startDistance = 0;
    },
  };
}

function armFullscreenLock() {
  if (fullscreenGuard) return;
  examIsActive = true;
  examContentZoom.enable();
  fullscreenGuard = initFullscreenGuard(() => {
    // Deliberately just calls the single reconciler rather than
    // duplicating lock logic here — this event only proves fullscreen
    // became null AT THIS MOMENT; reconcileExamLifecycle() re-reads
    // document.fullscreenElement itself rather than trusting that,
    // which matters because this callback can fire while the page is
    // hidden/backgrounded and the true state can have moved on by the
    // time anything actually runs.
    reconcileExamLifecycle();
  });
}

/**
 * THE single authoritative sync point between the real fullscreen state
 * (document.fullscreenElement — never visibilityState/blur/focus, which
 * prove nothing about fullscreen) and the exam's lock UI/state. Called
 * from three places: fullscreenchange itself (armFullscreenLock above),
 * the "Return to Fullscreen" button's success path, and the page-
 * lifecycle listeners below (visibilitychange→visible, pageshow, focus)
 * — the last group exists specifically because Android can silently
 * exit and/or re-enter fullscreen across a Home-button/Recent-Apps/
 * lock-screen cycle without firing (or without this page ever seeing)
 * a fullscreenchange event for every real transition, which previously
 * left isFullscreenLocked and the lock dialog's open state stuck out of
 * sync with reality — showModal() had already run, nothing ever called
 * close() again because nothing ever told it to, and the exam was
 * permanently inert behind an overlay with no fullscreenchange left to
 * fire and fix it. This function fixes that class of bug by re-deriving
 * the correct state FRESH every time it runs, from document.
 * fullscreenElement, rather than trusting whatever isFullscreenLocked
 * already says.
 *
 * Fully idempotent: every branch is guarded so a redundant call (state
 * already correct) changes nothing — no duplicate timer starts, no
 * duplicate showModal()/close() calls, no duplicate security-event
 * entries, no requestFullscreen() call of its own (never call that
 * without a real user gesture — see runFullscreenGate/the button
 * handler, which are the only two places that do).
 */
/** True whenever EITHER independent block reason applies — the one
 * check every state-changing exam action (goPrev/goNext/bookmark/
 * submit/etc.) uses, so a caller never has to know or care which
 * specific reason is currently active. */
function isExamBlocked() {
  return isFullscreenLocked || isViewportBlocked;
}

/** Makes the timer/pinch-zoom match the CURRENT combined block state.
 * Called after EITHER isFullscreenLocked or isViewportBlocked changes —
 * never called with stale reasoning about only one of them, so toggling
 * one flag can never accidentally resume the exam while the other
 * reason is still blocking. Idempotent via each target's own guards
 * (ExamTimer.start() calls stop() first internally; examContentZoom
 * just overwrites its internal enabled flag) — safe to call repeatedly
 * with no state change. */
function syncBlockedSideEffects() {
  if (isExamBlocked()) {
    if (timer) timer.stop();
    examContentZoom.disable();
  } else {
    if (timer) timer.start();
    // Only relevant for a test that actually requires fullscreen — for
    // one that doesn't, native browser zoom already works fine on its
    // own, and enabling the custom gesture here too would wrongly
    // hijack it (it calls preventDefault() on a 2-finger touchmove).
    if (fullscreenIsRequired()) examContentZoom.enable();
  }
}

function reconcileExamLifecycle() {
  if (!examIsActive || !fullscreenIsRequired()) return;
  const isFullscreen = !!document.fullscreenElement;

  if (isFullscreen) {
    if (isFullscreenLocked) {
      isFullscreenLocked = false;
      if (els.fullscreenLockModal.open) els.fullscreenLockModal.close();
      logSecurityEvent("fullscreen_entered");
      syncBlockedSideEffects();
    }
    // else: already unlocked and fullscreen is genuinely active — a true no-op.
  } else {
    if (!isFullscreenLocked) {
      isFullscreenLocked = true;
      logSecurityEvent("fullscreen_exited");
      syncBlockedSideEffects();
    }
    if (!els.fullscreenLockModal.open) els.fullscreenLockModal.showModal();
  }
}

/* =========================================================
   VIEWPORT GATE — mobile-only exam access (spec: Goal 1). A
   viewport-SIZE check only, using window.innerWidth/innerHeight —
   explicitly NOT a security mechanism (a desktop browser resized
   narrow reads as "mobile" the same as a real phone; this exists
   purely to keep the exam's mobile-only layout from ever being
   used in a shape it wasn't designed for, not to enforce a device
   policy). Independent of, and never interferes with, the
   fullscreen-lock system above — both feed the same combined
   isExamBlocked()/syncBlockedSideEffects() so either one alone is
   enough to pause the exam, and both must clear before it resumes.
   ========================================================= */
const MOBILE_MAX_WIDTH = 767;

/** "ok" = valid mobile-portrait shape. "rotate" = looks like a phone
 * that's currently sideways (its SHORT side still fits a phone) —
 * distinct from "desktop" (neither dimension resembles a phone at
 * all) so the message shown actually matches what's really going on,
 * per the spec's explicit ask for two different messages. */
function getViewportGateState() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  if (w <= MOBILE_MAX_WIDTH && h >= w) return "ok";
  if (h <= MOBILE_MAX_WIDTH && w > h) return "rotate";
  return "desktop";
}

/** Set only while the page hasn't shown either the exam-start-notice
 * or fullscreen-lock dialog yet — native <dialog> elements render in
 * the browser's top layer, which always wins over this plain fixed
 * div's z-index regardless of stacking order, so those dialogs must
 * never be allowed to open while the gate is blocking in the first
 * place. Holds which start path to resume once the viewport clears. */
let pendingInitialResumeFlag = null;

function updateViewportGate() {
  const state = getViewportGateState();
  const shouldBlock = state !== "ok";
  if (shouldBlock !== isViewportBlocked) {
    isViewportBlocked = shouldBlock;
    els.mobileGateOverlay.hidden = !shouldBlock;
    if (shouldBlock) {
      if (state === "rotate") {
        els.mobileGateTitle.textContent = "Rotate Your Phone";
        els.mobileGateText.textContent = "Please rotate your phone to portrait mode to continue this mock test.";
      } else {
        els.mobileGateTitle.textContent = "Mobile Device Required";
        els.mobileGateText.textContent = "This mock test is optimized for mobile devices in portrait view. Please open this page on a phone to begin.";
      }
    }
    syncBlockedSideEffects();
  }
  if (!shouldBlock && pendingInitialResumeFlag !== null) {
    const isResume = pendingInitialResumeFlag;
    pendingInitialResumeFlag = null;
    proceedToExamStart(isResume);
  }
}

/** The one place that decides whether it's safe to show the exam-start-
 * notice/resume-fullscreen-gate dialogs yet, replacing the direct
 * isResume branch that used to run unconditionally at this point in
 * init(). If the viewport isn't valid, nothing opens — not even a
 * dialog — until updateViewportGate() sees it clear and calls this
 * again with the same isResume value. */
function proceedToExamStart(isResume) {
  if (getViewportGateState() !== "ok") {
    pendingInitialResumeFlag = isResume;
    updateViewportGate();
    return;
  }
  if (isResume) {
    runFullscreenGate(() => {
      startTimer();
      beginSecuredExam();
    });
  } else {
    openExamStartNotice();
  }
}

/**
 * Runs onConfirmed() once fullscreen is confirmed active (or immediately,
 * if this test doesn't require it). Used for BOTH the very first "Start
 * Exam" click (isPreStart=true — that click IS the user gesture the
 * request needs) and every resume/reload (isPreStart=false — a page
 * load is never itself a user gesture, so instead of requesting
 * anything here, this opens the same lock overlay the mid-exam-exit
 * case uses and lets ITS button supply the click). One implementation
 * for both moments rather than two.
 */
async function runFullscreenGate(onConfirmed, isPreStart = false) {
  if (!fullscreenIsRequired()) {
    onConfirmed();
    return;
  }
  if (document.fullscreenElement) {
    armFullscreenLock();
    onConfirmed();
    return;
  }
  if (isPreStart) {
    els.startExamBtn.disabled = true;
    els.startExamError.hidden = true;
    const ok = await requestFullscreenAndVerify();
    els.startExamBtn.disabled = false;
    if (ok) {
      armFullscreenLock();
      onConfirmed();
    } else {
      els.startExamError.hidden = false;
      els.startExamBtn.textContent = "Enter Fullscreen";
    }
  } else {
    pendingFullscreenConfirmedCallback = onConfirmed;
    els.fullscreenLockError.hidden = true;
    if (!els.fullscreenLockModal.open) els.fullscreenLockModal.showModal();
  }
}

function openExamStartNotice() {
  const sec = test.securitySettings;
  els.examStartNoticeList.innerHTML = "";
  const lines = [];
  if (sec.disableCopy || sec.disableCut || sec.disablePaste) lines.push("Copying, cutting, and pasting are disabled.");
  if (sec.disableTextSelection) lines.push("Text selection is disabled.");
  if (sec.disableContextMenu) lines.push("Right-click is disabled.");
  if (sec.disablePrint) lines.push("Printing is disabled.");
  lines.push("Please remain on the exam screen.");
  lines.push("Previous sections cannot be reopened.");
  lines.forEach((line) => {
    const li = document.createElement("li");
    li.textContent = `• ${line}`;
    els.examStartNoticeList.appendChild(li);
  });
  els.examStartNoticeModal.showModal();
}

/** The first/last page index belonging to a given section — sections are always contiguous runs of pages, since a group belongs to exactly one section (see loader.js's normalizeGroup). */
function sectionPageRange(sectionIndex) {
  const indices = [];
  test.pages.forEach((p, i) => { if (p.sectionIndex === sectionIndex) indices.push(i); });
  return { first: indices[0], last: indices[indices.length - 1] };
}

/** Only the CURRENT section's questions — used for the palette (navigation must never reach into a locked or upcoming section) and section-scoped progress. */
function currentSectionQuestionIndex() {
  return test.questionIndex.filter((e) => e.sectionIndex === state.currentSectionIndex);
}

function hydrateFromSession(session) {
  state.studentName = session.studentName || "Student";
  state.currentSectionIndex = clampSectionIndex(session.currentSectionIndex || 0);
  state.completedSections = Array.isArray(session.completedSections) ? session.completedSections : [];
  state.securityEvents = Array.isArray(session.securityEvents) ? session.securityEvents : [];
  // Defensive floor: never restore into a page that belongs to an already-completed section, even if the raw stored pageIndex somehow predates it (e.g. session shape changed between visits).
  const { first, last } = sectionPageRange(state.currentSectionIndex);
  state.currentPageIndex = Math.min(Math.max(clampPageIndex(session.currentPageIndex || first), first), last);
  state.answers = session.answers || {};
  state.bookmarks = session.bookmarks || [];
  state.visited = session.visited || [];
  state.startedAt = session.startedAt || Date.now();
  state.remainingSeconds = test.noTimeLimit
    ? Number.MAX_SAFE_INTEGER
    : typeof session.remainingSeconds === "number"
    ? session.remainingSeconds
    : test.durationMinutes * 60;
}

function clampPageIndex(i) {
  return Math.min(Math.max(i, 0), test.pages.length - 1);
}

function clampSectionIndex(i) {
  return Math.min(Math.max(i, 0), test.sections.length - 1);
}

function persistSession() {
  if (!test) return;
  saveSession({
    testId: test.id,
    studentName: state.studentName,
    startedAt: state.startedAt,
    durationSeconds: test.durationMinutes * 60,
    remainingSeconds: state.remainingSeconds,
    currentPageIndex: state.currentPageIndex,
    currentSectionIndex: state.currentSectionIndex,
    completedSections: state.completedSections,
    securityEvents: state.securityEvents,
    answers: state.answers,
    bookmarks: state.bookmarks,
    visited: state.visited,
  });
}

/* =========================================================
   RENDERING — one GROUP (page) at a time
   ========================================================= */
function renderPage(pageIndex) {
  const group = test.pages[pageIndex];
  if (!group) return;

  group.questions.forEach((q) => markVisited(q.id));

  renderSectionBanner(group);
  renderGroupContent(group);
  renderProgress(group);

  const { first, last } = sectionPageRange(state.currentSectionIndex);
  els.prevBtn.disabled = pageIndex === first;
  const isLastPageOfSection = pageIndex === last;
  const isFinalSection = state.currentSectionIndex === test.sections.length - 1;
  els.nextBtnLabel.textContent = isLastPageOfSection ? (isFinalSection ? "Finish" : "Next Section") : "Next";

  window.scrollTo({ top: 0, behavior: "smooth" });
}

function renderSectionBanner(group) {
  if (group.sectionIndex === lastRenderedSectionIndex) {
    els.sectionBanner.hidden = true;
    return;
  }
  lastRenderedSectionIndex = group.sectionIndex;
  els.sectionBanner.hidden = false;
  els.sectionBannerIndex.textContent = `Section ${group.sectionIndex + 1} of ${test.sections.length}`;
  els.sectionBannerTitle.textContent = group.sectionTitle;
}

function renderProgress(group) {
  const sectionEntries = currentSectionQuestionIndex();
  const orders = group.questions.map((q) => sectionEntries.findIndex((e) => e.id === q.id) + 1);
  const total = sectionEntries.length;
  const label = orders.length > 1 ? `Question ${orders[0]}-${orders[orders.length - 1]} of ${total}` : `Question ${orders[0]} of ${total}`;
  els.examProgressText.textContent = label;
  els.progressBarFill.style.width = `${(orders[orders.length - 1] / total) * 100}%`;
}

/** The persistent, informational-only 4-section indicator — never clickable; completed sections read as locked/done, the current one is highlighted, upcoming ones are visibly inert. Re-rendered on init and every time a section actually advances. */
function renderSectionProgress() {
  els.examSectionProgress.innerHTML = "";
  let currentEl = null;
  test.sections.forEach((section, i) => {
    const isCompleted = i < state.currentSectionIndex;
    const isCurrent = i === state.currentSectionIndex;
    const item = document.createElement("div");
    item.className = "exam-section-progress-item" + (isCompleted ? " completed" : isCurrent ? " current" : " upcoming");
    if (isCurrent) {
      item.setAttribute("aria-current", "true");
      currentEl = item;
    }
    const glyph = isCompleted ? "✓" : isCurrent ? "●" : "○";
    item.innerHTML = `<span class="exam-section-progress-glyph">${glyph}</span><span class="exam-section-progress-title">${escapeHtmlLocal(section.title)}</span>`;
    els.examSectionProgress.appendChild(item);
  });
  // Keep the active section visible without requiring the student to
  // manually scroll the row — relevant once section count/name length
  // exceeds what fits in one screen width.
  currentEl?.scrollIntoView({ behavior: "smooth", inline: "nearest", block: "nearest" });
}

/** Tiny local escaper — this file has no existing HTML-escape import and section titles are trusted admin data anyway (never rendered via innerHTML elsewhere without going through groupRenderer's own escaping), but a section title is technically free text so this stays defensive rather than assuming it. */
function escapeHtmlLocal(str) {
  return String(str || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function renderGroupContent(group) {
  els.groupContent.innerHTML = "";

  const sharedBlock = buildSharedBlock(group);
  if (sharedBlock) els.groupContent.appendChild(sharedBlock);

  renderQuestionList(group);
}

/**
 * Rebuilds ONLY the question cards (radio selections, bookmarks) for
 * the current group — deliberately leaves the shared block (built by
 * buildSharedBlock: the group's audio/image/passage) completely alone.
 *
 * Selecting an answer used to call the FULL renderGroupContent(),
 * which does `els.groupContent.innerHTML = ""` and rebuilds
 * everything from scratch — including a brand-new <audio> element,
 * which necessarily reset/stopped any in-progress playback the instant
 * a student picked an answer. This is what actually fixes that: only
 * the part of the DOM that can genuinely change on a selection (which
 * option is marked selected, the listening "N/M answered" hint) gets
 * rebuilt; the audio/image node itself is never touched, so playback
 * continues uninterrupted.
 */
function renderQuestionList(group) {
  els.groupContent.querySelector(".group-completion-hint")?.remove();
  els.groupContent.querySelector(".question-block-list")?.remove();

  if (group.type === "listening_group") {
    const completion = computeGroupCompletion(group, state.answers);
    if (!completion.complete) {
      const hint = document.createElement("p");
      hint.className = "group-completion-hint";
      hint.textContent = `Answer all ${completion.total} questions in this section before continuing (${completion.answered}/${completion.total} answered).`;
      els.groupContent.appendChild(hint);
    }
  }

  const list = document.createElement("div");
  list.className = "question-block-list";
  group.questions.forEach((q) => {
    const entry = test.questionIndex.find((e) => e.id === q.id);
    list.appendChild(
      buildQuestionBlock(q, entry.order, group, {
        readOnly: false,
        selectedAnswer: state.answers[q.id] ?? null,
        onSelectOption: (option) => selectOption(q.id, option),
        bookmarked: state.bookmarks.includes(q.id),
        onToggleBookmark: (e) => toggleBookmark(q.id, e.currentTarget),
      })
    );
  });
  els.groupContent.appendChild(list);
}

/**
 * Purely updates which option is marked selected for ONE question,
 * directly on the already-rendered DOM — never removes or recreates
 * any card, which is exactly why this is safe to call on every answer
 * selection. renderQuestionList() above rebuilds every card from
 * scratch (needed for genuine navigation to a new group), but a
 * "single"-type question can have its OWN <audio> element rendered
 * inside its card by buildQuestionBlock() (see groupRenderer.js) — a
 * full rebuild on every selection was destroying and recreating that
 * audio every time, restarting playback, even though the earlier fix
 * for the SHARED group audio (buildSharedBlock, listening groups) was
 * already correct. This function is what closes that second, real gap:
 * it only ever toggles a class and a `checked` property on inputs that
 * already exist, so nothing inside the card — audio, image, or
 * otherwise — is ever destroyed by selecting an answer.
 */
function updateOptionSelectionInDOM(questionId, selectedOption) {
  const card = document.getElementById(`question-anchor-${questionId}`);
  if (!card) return;
  card.querySelectorAll(".option-item").forEach((item) => {
    const input = item.querySelector("input");
    const isSelected = input && input.value === selectedOption;
    item.classList.toggle("selected", isSelected);
    if (input) input.checked = isSelected;
  });
}

/** Same "never destroy an existing card" principle as above — only touches the one text hint (which contains no media), never the question cards or the shared block. */
function updateListeningHintInDOM(group) {
  if (group.type !== "listening_group") return;
  const completion = computeGroupCompletion(group, state.answers);
  const existingHint = els.groupContent.querySelector(".group-completion-hint");
  if (completion.complete) {
    existingHint?.remove();
    return;
  }
  const text = `Answer all ${completion.total} questions in this section before continuing (${completion.answered}/${completion.total} answered).`;
  if (existingHint) {
    existingHint.textContent = text;
  } else {
    const hint = document.createElement("p");
    hint.className = "group-completion-hint";
    hint.textContent = text;
    const list = els.groupContent.querySelector(".question-block-list");
    els.groupContent.insertBefore(hint, list);
  }
}

/* =========================================================
   STATE MUTATIONS
   ========================================================= */
function markVisited(questionId) {
  if (!state.visited.includes(questionId)) state.visited.push(questionId);
}

function selectOption(questionId, option) {
  state.answers[questionId] = option;
  updateOptionSelectionInDOM(questionId, option);
  updateListeningHintInDOM(test.pages[state.currentPageIndex]);
  refreshPaletteAndSummary();
  autoSaveScheduled();
}

function toggleBookmark(questionId, btnEl) {
  if (isExamBlocked()) return;
  const idx = state.bookmarks.indexOf(questionId);
  if (idx === -1) state.bookmarks.push(questionId);
  else state.bookmarks.splice(idx, 1);
  btnEl.setAttribute("aria-pressed", String(idx === -1));
  refreshPaletteAndSummary();
  autoSaveScheduled();
}

function jumpToQuestionId(questionId) {
  if (isExamBlocked()) return;
  const location = findQuestionLocation(test, questionId);
  if (!location) return;
  // Defensive backstop — the palette itself only ever renders the current section's questions (see currentSectionQuestionIndex), but this guards against jumping to a locked/upcoming section by any other path (e.g. a stale anchor).
  if (location.entry.sectionIndex !== state.currentSectionIndex) return;
  const targetPageIndex = location.entry.pageIndex;
  const samePage = targetPageIndex === state.currentPageIndex;
  state.currentPageIndex = targetPageIndex;
  renderPage(state.currentPageIndex);
  refreshPaletteAndSummary();
  persistSession();
  closePalette();

  requestAnimationFrame(() => {
    const anchor = document.getElementById(`question-anchor-${questionId}`);
    anchor?.scrollIntoView({ behavior: samePage ? "smooth" : "auto", block: "start" });
  });
}

function goPrev() {
  if (isExamBlocked()) return;
  const { first } = sectionPageRange(state.currentSectionIndex);
  if (state.currentPageIndex > first) {
    state.currentPageIndex -= 1;
    renderPage(state.currentPageIndex);
    refreshPaletteAndSummary();
    persistSession();
  }
}

function goNext() {
  if (isExamBlocked()) return;
  const currentGroup = test.pages[state.currentPageIndex];

  // Any required question on the page currently being LEFT blocks
  // advancing — but silently: no popup, no modal, no toast, no visual
  // feedback of any kind (per explicit owner request). The student just
  // stays on the current question, exactly as if Next did nothing,
  // until they answer it. This mirrors the listening-group completion
  // check right below, which already worked this way.
  const missingOnThisPage = findMissingRequiredQuestions(state.currentSectionIndex).filter(
    (entry) => entry.pageIndex === state.currentPageIndex
  );
  if (missingOnThisPage.length > 0) {
    return;
  }

  // Spec requirement: a listening group must be fully answered before advancing.
  if (currentGroup.type === "listening_group") {
    const completion = computeGroupCompletion(currentGroup, state.answers);
    if (!completion.complete) {
      updateListeningHintInDOM(currentGroup); // only the "N/M answered" hint text changes here — the question cards themselves haven't changed, so there's nothing to touch, and nothing to risk destroying
      return;
    }
  }

  const { last } = sectionPageRange(state.currentSectionIndex);
  if (state.currentPageIndex < last) {
    state.currentPageIndex += 1;
    renderPage(state.currentPageIndex);
    refreshPaletteAndSummary();
    persistSession();
    return;
  }

  // Previously, reaching the last page of a section re-checked the WHOLE
  // section and popped the same "Required Question" warning if an
  // earlier page's required question had been skipped (e.g. via a
  // palette jump straight to the last page). That popup is removed
  // per the owner's explicit request, and — unlike the per-page check
  // above — it is NOT replaced with a silent block: the student would
  // have no visible cause and no way to fix a page they've already left.
  // The real safety net for a truly-skipped required question still
  // exists, untouched, at actual final submission time: openSubmitConfirm()
  // below shows its own inline required-question list and disables the
  // Submit button — a genuinely different, already-existing mechanism,
  // not this popup.
  const isFinalSection = state.currentSectionIndex === test.sections.length - 1;
  if (isFinalSection) {
    openSubmitConfirm();
  } else {
    openSectionCompleteConfirm();
  }
}

/** Permanently advances past the current section — called only after the section-complete confirmation and the brief transition animation. This is the one place `currentSectionIndex`/`completedSections` ever move forward; nothing else in this file mutates them. */
function advanceToNextSection() {
  const finishedIndex = state.currentSectionIndex;
  if (!state.completedSections.includes(finishedIndex)) state.completedSections.push(finishedIndex);
  state.currentSectionIndex = clampSectionIndex(finishedIndex + 1);
  state.currentPageIndex = sectionPageRange(state.currentSectionIndex).first;
  lastRenderedSectionIndex = -1; // force the section banner to show again for the new section
  persistSession();
  renderSectionProgress();
  renderPalette(els.paletteGrid, currentSectionQuestionIndex(), jumpToQuestionId);
  renderPage(state.currentPageIndex);
  refreshPaletteAndSummary();
}

function openSectionCompleteConfirm() {
  els.sectionCompleteName.textContent = test.sections[state.currentSectionIndex].title;
  els.sectionCompleteModal.showModal();
}

/** Brief, non-interactive confirmation shown between "section locked" and the next section actually appearing — purely informational, per spec ~500-1200ms. */
function showSectionTransition(onDone) {
  const fromTitle = test.sections[state.currentSectionIndex].title;
  const isFinalSection = state.currentSectionIndex === test.sections.length - 1;
  const toTitle = isFinalSection ? null : test.sections[state.currentSectionIndex + 1].title;

  els.sectionTransitionLabel.textContent = "Section Complete";
  els.sectionTransitionFromName.textContent = fromTitle;
  els.sectionTransitionArrowRow.hidden = !toTitle;
  if (toTitle) els.sectionTransitionToName.textContent = toTitle;

  els.sectionTransitionOverlay.hidden = false;
  requestAnimationFrame(() => els.sectionTransitionOverlay.classList.add("visible"));
  setTimeout(() => {
    els.sectionTransitionOverlay.classList.remove("visible");
    setTimeout(() => {
      els.sectionTransitionOverlay.hidden = true;
      onDone();
    }, 200); // matches the CSS fade-out duration
  }, 900);
}

/**
 * Same overlay/animation as showSectionTransition() above — reused, not
 * duplicated — but for the moment the whole exam finishes, right before
 * leaving for the result page. Shows a short message (no
 * from/arrow-to-next-section row, since there's nothing "next" to name)
 * then calls onDone(), which callers use to actually navigate.
 *
 * Deliberately shorter than showSectionTransition()'s own timing: by
 * the time this runs, the attempt is ALREADY confirmed persisted
 * server-side (both callers only reach this after a successful
 * submitAttemptServerSide()) — this delay is pure post-persistence
 * animation, never a stand-in for unfinished work, so there's no
 * correctness reason to hold it at the longer duration. Still keeps a
 * brief, real "Exam Submitted" confirmation rather than navigating
 * instantly with zero acknowledgment.
 */
function showFinishTransition(message, onDone) {
  els.sectionTransitionLabel.textContent = message;
  els.sectionTransitionFromName.textContent = "";
  els.sectionTransitionArrowRow.hidden = true;

  els.sectionTransitionOverlay.hidden = false;
  requestAnimationFrame(() => els.sectionTransitionOverlay.classList.add("visible"));
  setTimeout(() => {
    els.sectionTransitionOverlay.classList.remove("visible");
    setTimeout(() => {
      els.sectionTransitionOverlay.hidden = true;
      onDone();
    }, 200);
  }, 500);
}

function refreshPaletteAndSummary() {
  updatePaletteState(els.paletteGrid, {
    questionIndex: test.questionIndex,
    answers: state.answers,
    visited: state.visited,
    bookmarks: state.bookmarks,
    currentPageIndex: state.currentPageIndex,
  });
  const summary = computeSummary(test.questionIndex, state.answers, state.bookmarks);
  els.summaryAnswered.textContent = String(summary.answered);
  els.summaryUnanswered.textContent = String(summary.unanswered);
  els.summaryBookmarked.textContent = String(summary.bookmarked);
}

/* =========================================================
   PALETTE BOTTOM SHEET
   ========================================================= */
function openPalette() {
  els.sheetBackdrop.hidden = false;
  els.paletteSheet.hidden = false;
  requestAnimationFrame(() => els.paletteSheet.classList.add("open"));
  els.paletteToggleBtn.setAttribute("aria-expanded", "true");
}
function closePalette() {
  els.paletteSheet.classList.remove("open");
  els.paletteToggleBtn.setAttribute("aria-expanded", "false");
  setTimeout(() => {
    els.sheetBackdrop.hidden = true;
    els.paletteSheet.hidden = true;
  }, 260);
}
function togglePalette() {
  if (els.paletteSheet.hidden) openPalette();
  else closePalette();
}

/* =========================================================
   TIMER
   ========================================================= */
function startTimer() {
  if (test.noTimeLimit) {
    els.timerText.textContent = "No limit";
    if (els.bottomTimerText) els.bottomTimerText.textContent = "No limit";
    return;
  }
  timer = new ExamTimer(
    state.remainingSeconds,
    (remaining) => {
      state.remainingSeconds = remaining;
      els.timerText.textContent = formatTime(remaining);
      els.timerDisplay.classList.remove("timer-warning", "timer-danger");
      const cls = getTimerState(remaining);
      if (cls) els.timerDisplay.classList.add(cls);
      // Same time in the bottom bar (always visible on every phone).
      if (els.bottomTimerText) {
        els.bottomTimerText.textContent = formatTime(remaining);
        els.bottomTimerDisplay.classList.remove("timer-warning", "timer-danger");
        if (cls) els.bottomTimerDisplay.classList.add(cls);
      }
      persistSession();
    },
    () => submitTest(true)
  );
  timer.start();
}

/* =========================================================
   SUBMIT FLOW — iterates every question across every section/group
   ========================================================= */
function openSubmitConfirm() {
  if (isExamBlocked()) return;
  const summary = computeSummary(test.questionIndex, state.answers, state.bookmarks);
  els.confirmAnswered.textContent = String(summary.answered);
  els.confirmUnanswered.textContent = String(summary.unanswered);
  els.confirmBookmarked.textContent = String(summary.bookmarked);

  const missingRequired = findMissingRequiredQuestions();
  els.requiredWarning.hidden = missingRequired.length === 0;
  els.requiredWarningList.innerHTML = "";
  missingRequired.forEach((entry) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "required-warning-item";
    btn.textContent = `Q${entry.order}`;
    btn.addEventListener("click", () => { els.submitConfirmModal.close(); jumpToQuestionId(entry.id); });
    els.requiredWarningList.appendChild(btn);
  });
  els.confirmSubmitBtn.disabled = missingRequired.length > 0;

  els.submitConfirmModal.showModal();
}

/** Every required-but-unanswered question, in question order — used both to block submission (spec: "required questions must be answered before submitting") and to let the admin/student jump straight to each one from the confirmation dialog. */
/** With no argument, scans the WHOLE exam (used as a final belt-and-suspenders check right before submission, even though by then every prior section's gate has already passed). With a sectionIndex, scans only that section (used by goNext()'s per-section gate). */
function findMissingRequiredQuestions(sectionIndex = null) {
  return test.questionIndex
    .filter((entry) => sectionIndex === null || entry.sectionIndex === sectionIndex)
    .map((entry) => {
      const group = test.pages[entry.pageIndex];
      const q = group.questions.find((qq) => qq.id === entry.id);
      return { ...entry, required: q?.required };
    })
    .filter((entry) => entry.required && (state.answers[entry.id] === undefined || state.answers[entry.id] === null));
}

// Single authoritative guard against duplicate submission — the ONLY
// place that can be entered from multiple independent triggers at
// once (timer expiry, the Finish button, and a Retry click could in
// principle all reach submitTest() within the same tick). Reset to
// false only on a genuine failure path (see the two `return` points
// below) so an explicit Retry can still go through; left true forever
// on success, since the page navigates away right after anyway.
let submissionInProgress = false;

async function submitTest(isAutoSubmit = false) {
  if (submissionInProgress) return;
  if (isExamBlocked()) return; // defense-in-depth — goNext()/openSubmitConfirm() already block the normal path here, but this covers any other trigger too
  submissionInProgress = true;
  if (timer) timer.stop();
  logSecurityEvent("exam_submitted");

  const params = new URLSearchParams(window.location.search);
  const isDraftPreview = params.get("adminPreview") === "1";

  // Draft preview (admin's own unsaved local draft, opened via "Test as
  // User" in the editor) never touches Supabase at all — there's no
  // attempt row, no server to ask, and the admin is allowed to see
  // correctOption in their own unpublished content anyway. This is the
  // ONE path that still computes a score locally in the browser — every
  // other path (real students, and admin "Preview as User" of a real
  // published test) is server-authoritative, below.
  if (isDraftPreview) {
    submitDraftPreviewLocally(isAutoSubmit);
    return;
  }

  // Everyone else: send raw answers only — never a score, never
  // correctOption, never isCorrect — and let the submit-attempt Edge
  // Function (which loads the REAL test content server-side, including
  // for admin live-preview) be the only source of truth. See
  // js/loader.js's get_exam_content() RPC call for the matching
  // server-side half of this: the content THIS page holds in memory
  // for an ordinary student never contained correctOption in the first
  // place, so there'd be nothing meaningful to score locally even if we
  // tried.
  if (!state.attemptId) {
    submissionInProgress = false;
    showSubmitFailedModal(isAutoSubmit, "No attempt was recorded for this exam session — please check your connection and try again.");
    return;
  }

  els.confirmSubmitBtn.disabled = true;
  els.confirmSubmitBtn.textContent = "Submitting…";
  // Animated "Saving → Checking → Preparing" screen while the server
  // scores the attempt; also prefetches the result page's files.
  const progress = showSubmitProgress({ resultScript: "js/result.js?v=22", resultCss: "css/result.css?v=11" });

  const serverResult = await submitAttemptServerSide(state.attemptId, {
    answers: state.answers,
    securityEvents: state.securityEvents,
    autoSubmitted: isAutoSubmit,
    studentName: state.studentName,
  });

  els.confirmSubmitBtn.disabled = false;
  els.confirmSubmitBtn.textContent = "Submit Exam";

  if (!serverResult) {
    // Deliberately do NOT fall back to a locally-computed result here —
    // the client never had correctOption for a real student's session,
    // so there is nothing honest to show. Keep the session (answers are
    // NOT lost) and offer a retry instead.
    submissionInProgress = false;
    progress.fail();
    showSubmitFailedModal(isAutoSubmit);
    return;
  }

  saveResult(serverResult, state.attemptId);
  clearSession();
  allowUnload = true;
  const resultParams = new URLSearchParams(window.location.search);
  resultParams.set("attemptId", state.attemptId);
  // The progress screen's own "Submitted!" check replaces the old
  // 0.7 s "Exam Submitted" overlay — one less delay before the result.
  await progress.done();
  window.location.href = `result.html?${resultParams.toString()}`;
}

/** The one place client-side scoring still happens — admin's own unsaved local draft only (see submitTest()'s isDraftPreview branch above). Logic unchanged from before the correctOption security fix; this content never leaves the admin's own browser. */
function submitDraftPreviewLocally(isAutoSubmit) {
  let correct = 0;
  let wrong = 0;
  let skipped = 0;
  let marksScored = 0;

  const sectionAgg = new Map();

  const detailedAnswers = test.questionIndex.map((entry) => {
    const group = test.pages[entry.pageIndex];
    const q = group.questions.find((qq) => qq.id === entry.id);
    const given = state.answers[q.id];
    const isAnswered = given !== undefined && given !== null;
    const isCorrect = isAnswered && given === q.correctOption;

    if (!sectionAgg.has(entry.sectionTitle)) {
      sectionAgg.set(entry.sectionTitle, { sectionId: test.sections[entry.sectionIndex]?.id || entry.sectionTitle, totalQuestions: 0, correct: 0, wrong: 0, earnedPoints: 0, availablePoints: 0 });
    }
    const agg = sectionAgg.get(entry.sectionTitle);
    agg.totalQuestions += 1;
    agg.availablePoints += q.marks;

    if (!isAnswered) skipped += 1;
    else if (isCorrect) {
      correct += 1;
      marksScored += q.marks;
      agg.correct += 1;
      agg.earnedPoints += q.marks;
    } else {
      wrong += 1;
      agg.wrong += 1;
    }

    return {
      questionId: q.id,
      order: entry.order,
      question: q.text,
      passage: group.type === "passage_group" ? group.passageText : null,
      options: q.options,
      correctOption: q.correctOption,
      givenOption: given ?? null,
      isCorrect,
      explanation: q.explanation,
      marks: q.marks,
      imageUrl: group.imageUrl,
      audioUrl: group.audioUrl,
      bookmarked: state.bookmarks.includes(q.id),
      sectionTitle: entry.sectionTitle,
      groupType: group.type,
    };
  });

  const percentage = test.totalMarks > 0 ? Math.round((marksScored / test.totalMarks) * 1000) / 10 : 0;
  const rs = test.resultSettings;
  const finalScore = convertRawScore(marksScored, test.totalMarks, rs);
  const passed = finalScore >= rs.passingScore;
  const sections = [...sectionAgg.values()].map((s) => ({
    ...s,
    percentage: s.availablePoints > 0 ? Math.round((s.earnedPoints / s.availablePoints) * 100) : 0,
  }));

  const result = {
    testId: test.id,
    testTitle: test.title,
    category: test.category,
    studentName: state.studentName,
    submittedAt: new Date().toISOString(),
    autoSubmitted: isAutoSubmit,
    totalQuestions: test.totalQuestions,
    correct,
    wrong,
    skipped,
    marksScored,
    totalMarks: test.totalMarks,
    percentage,
    passMarks: test.passMarks,
    passed,
    answers: detailedAnswers,
    sections,
    finalScore,
    resultSettings: rs,
    securityEvents: state.securityEvents,
  };

  saveResult(result);
  clearSession();
  allowUnload = true;
  showFinishTransition("Exam Submitted", () => {
    window.location.href = "result.html?adminPreview=1";
  });
}

/** Shown when submitAttemptServerSide() fails for a real (non-draft-preview) submission — offline, the Edge Function not deployed, etc. Deliberately blocking and retry-only, never a silent fallback to a fabricated score. The session is NOT cleared, so Retry re-sends the exact same answers. */
function showSubmitFailedModal(isAutoSubmit, message) {
  els.submitFailedMessage.textContent =
    message || "Your exam couldn't be submitted — please check your internet connection. Your answers are saved; do not close this tab.";
  pendingRetryIsAutoSubmit = isAutoSubmit;
  if (!els.submitFailedModal.open) els.submitFailedModal.showModal();
}

/** Converts a raw marks-scored value into the score shown on the JFT-style result panel, per the test's configured mode (raw/percentage/scaled) — see loader.js's DEFAULT_RESULT_SETTINGS for the field shapes. Always clamped to [minScore, maxScore] for a defensible bar-marker position even with unusual settings. Exported (not just used internally) so this is the one place the logic lives and can be tested directly, per "do not duplicate score-calculation logic in multiple places". */
export function convertRawScore(raw, totalMarks, rs) {
  let value;
  if (rs.scoreMode === "percentage") {
    const pct = totalMarks > 0 ? raw / totalMarks : 0;
    value = rs.minScore + pct * (rs.maxScore - rs.minScore);
  } else if (rs.scoreMode === "scaled") {
    const rawMin = typeof rs.rawMin === "number" ? rs.rawMin : 0;
    const rawMax = typeof rs.rawMax === "number" && rs.rawMax !== null ? rs.rawMax : totalMarks;
    const span = rawMax - rawMin;
    const t = span > 0 ? Math.min(1, Math.max(0, (raw - rawMin) / span)) : 0;
    value = rs.finalMin + t * (rs.finalMax - rs.finalMin);
  } else {
    value = raw; // "raw" mode — the displayed score IS the marks scored
  }
  return Math.round(Math.min(rs.maxScore, Math.max(rs.minScore, value)));
}

/* =========================================================
   SECURITY WIRING (see security.js for what is/isn't enforceable)
   ========================================================= */
/**
 * NOTE: "auto_submit" used to be a real, distinct thresholdAction that
 * called submitTest(true) here. Per explicit spec, security events —
 * including reaching the max violation count — must never trigger
 * automatic submission; only the exam timer reaching zero may (see
 * startTimer()'s onExpire). "auto_submit" is folded into the same
 * warn-only behavior as "warn" below so any test an admin previously
 * configured with thresholdAction: "auto_submit" still runs (doesn't
 * error), but no longer actually submits on it — worth the admin
 * knowing if they were relying on that setting.
 */
function applyIntegrityThresholdAction() {
  switch (test.securitySettings.thresholdAction) {
    case "auto_submit":
    case "warn":
      els.visibilityWarningText.innerHTML = "Maximum allowed violations reached.<br />Any further violation may end your exam.";
      if (!els.visibilityWarningModal.open) els.visibilityWarningModal.showModal();
      break;
    case "continue":
    default:
      break;
  }
}

/** Traps the browser Back button while an exam session is active — every Back press just re-pushes the current URL, so there's never anywhere "back" to actually go to (no route to a previous, now-locked section exists in this single-page design, but this also blocks the trivial case of the browser history containing e.g. the index.html "enter your name" page from before the exam started). Only installed once, in init(). */
function initBackButtonTrap() {
  if (backButtonTrapActive) return;
  backButtonTrapActive = true;
  history.pushState(null, "", location.href);
  window.addEventListener("popstate", () => {
    history.pushState(null, "", location.href);
  });
}

const SECURITY_TOAST_MESSAGES = {
  copy_attempt: "🔒 Copying is disabled during the exam.",
  cut_attempt: "🔒 Cutting is disabled during the exam.",
  paste_attempt: "🔒 Pasting is disabled during the exam.",
  context_menu_attempt: "🔒 Context menu is disabled during the exam.",
  select_attempt: null, // silent — selection blocks constantly during normal reading/scrolling, a toast per attempt would be spammy
  drag_attempt: null,
  print_attempt: "🔒 Printing is disabled during the exam.",
};

/** Structured, timestamped security event log — kept on the result the student submits (see submitTest) since this is a static, serverless site with no backend to report to live; see the DATA SAFETY note in the FINAL GOAL section of this feature's own spec for why this can only ever be a local record of the student's own attempt, not a real-time admin-facing feed. */
function logSecurityEvent(type) {
  if (test && test.securitySettings && test.securitySettings.trackSecurityEvents === false) return;
  state.securityEvents.push({ type, timestamp: Date.now() });
  autoSaveScheduled();
}

let toastHideTimeoutId = null;
function showSecurityToast(message) {
  if (!message) return; // some attempt kinds are intentionally silent, see SECURITY_TOAST_MESSAGES
  els.securityToastContainer.innerHTML = "";
  const toast = document.createElement("div");
  toast.className = "security-toast";
  toast.textContent = message;
  els.securityToastContainer.appendChild(toast);
  requestAnimationFrame(() => toast.classList.add("visible"));
  if (toastHideTimeoutId) clearTimeout(toastHideTimeoutId);
  toastHideTimeoutId = setTimeout(() => {
    toast.classList.remove("visible");
    setTimeout(() => toast.remove(), 250);
  }, 1800);
}

function initSecurity() {
  const sec = test.securitySettings;
  logSecurityEvent("exam_started");
  els.examModeIndicator.hidden = false;

  if (sec.disableTextSelection || sec.disableCopy || sec.disableCut || sec.disablePaste || sec.disableContextMenu) {
    lockdownInputSurface(
      document.body,
      {
        copy_attempt: sec.disableCopy,
        cut_attempt: sec.disableCut,
        paste_attempt: sec.disablePaste,
        context_menu_attempt: sec.disableContextMenu,
        select_attempt: sec.disableTextSelection,
        // Dragging content out isn't its own admin toggle in the spec's settings list — tie it to whichever "don't let them extract content" flags are on.
        drag_attempt: sec.disableTextSelection || sec.disableCopy,
      },
      (kind) => {
        logSecurityEvent(kind);
        showSecurityToast(SECURITY_TOAST_MESSAGES[kind]);
      }
    );
  }

  if (sec.blockShortcuts) blockKeyboardShortcuts();

  if (sec.disablePrint) {
    window.addEventListener("beforeprint", () => {
      logSecurityEvent("print_attempt");
      showSecurityToast(SECURITY_TOAST_MESSAGES.print_attempt);
    });
  }

  if (sec.blockShortcuts) {
    startDevToolsHeuristic(
      () => {
        logSecurityEvent("devtools_shortcut_attempt");
        els.devtoolsWarningText.textContent =
          "Your exam session is currently paused because the exam security requirements were interrupted.";
        if (!els.devtoolsWarningModal.open) els.devtoolsWarningModal.showModal();
      },
      () => {
        logSecurityEvent("devtools_shortcut_attempt");
        els.devtoolsWarningText.textContent =
          "Your exam session is currently paused because the exam security requirements were interrupted again. Please close developer tools and continue.";
        if (!els.devtoolsWarningModal.open) els.devtoolsWarningModal.showModal();
        // Deliberately no longer auto-submits here. Per spec, the ONLY
        // event allowed to trigger automatic submission is the exam
        // timer reaching zero (see startTimer()'s onExpire callback) —
        // a repeated devtools-shortcut attempt is a security EVENT, and
        // security events are logged/warned, never auto-submitted.
      }
    );
  }

  if (sec.detectTabSwitch) {
    initVisibilityGuard({
      maxViolations: sec.maxViolations,
      onHidden: () => {
        logSecurityEvent("tab_hidden");
        if (timer) timer.stop();
      },
      onResumeAfterPauseCap: () => {
        if (timer && !test.noTimeLimit) timer.start();
      },
      onRestored: ({ count, maxViolations }) => {
        logSecurityEvent("tab_returned");
        if (timer && !test.noTimeLimit) timer.start();
        els.visibilityWarningText.innerHTML = `Leaving the exam window is discouraged.<br />Violation: ${count} of ${maxViolations}.`;
        if (!els.visibilityWarningModal.open) els.visibilityWarningModal.showModal();
      },
      onThresholdReached: () => applyIntegrityThresholdAction(),
    });
  }
}

/* =========================================================
   EVENT BINDING
   ========================================================= */
function bindEvents() {
  els.prevBtn.addEventListener("click", goPrev);
  els.nextBtn.addEventListener("click", goNext);

  els.paletteToggleBtn.addEventListener("click", togglePalette);
  els.sheetBackdrop.addEventListener("click", closePalette);
  bindSwipeToClose(els.sheetDragHandle, els.paletteSheet, closePalette);

  els.cancelSubmitBtn.addEventListener("click", () => els.submitConfirmModal.close());
  els.confirmSubmitBtn.addEventListener("click", () => {
    els.submitConfirmModal.close();
    submitTest(false);
  });
  els.retrySubmitBtn.addEventListener("click", () => {
    els.submitFailedModal.close();
    submitTest(pendingRetryIsAutoSubmit);
  });

  els.startExamBtn.addEventListener("click", () => {
    runFullscreenGate(() => {
      els.examStartNoticeModal.close();
      startTimer();
      beginSecuredExam();
    }, true);
  });

  // Shared by both moments that show this overlay: a mid-exam exit
  // (fullscreenGuard already armed, timer already stopped) and a
  // resume that needs fullscreen reconfirmed before the exam has even
  // started ticking (pendingFullscreenConfirmedCallback holds what to
  // run next in that case). See runFullscreenGate()/armFullscreenLock().
  els.fullscreenLockBtn.addEventListener("click", async () => {
    els.fullscreenLockError.hidden = true;
    els.fullscreenLockBtn.disabled = true;
    const ok = await requestFullscreenAndVerify();
    els.fullscreenLockBtn.disabled = false;
    if (!ok) {
      els.fullscreenLockError.hidden = false;
      return;
    }
    els.fullscreenLockModal.close();
    if (pendingFullscreenConfirmedCallback) {
      const cb = pendingFullscreenConfirmedCallback;
      pendingFullscreenConfirmedCallback = null;
      armFullscreenLock();
      cb();
    } else {
      // Fullscreen is now genuinely active (just confirmed above) —
      // let the single reconciler do the actual unlock, exactly the
      // same way it would if Android had silently restored fullscreen
      // on its own; no logic duplicated here.
      reconcileExamLifecycle();
    }
  });
  // Never Escape-dismissible — the whole point of this overlay is that
  // there is no way past it except actually restoring fullscreen (same
  // established exception as resumeChoiceModal above).
  els.fullscreenLockModal.addEventListener("cancel", (e) => e.preventDefault());

  els.stayInSectionBtn.addEventListener("click", () => els.sectionCompleteModal.close());
  els.continueToNextSectionBtn.addEventListener("click", () => {
    els.sectionCompleteModal.close();
    showSectionTransition(() => advanceToNextSection());
  });

  els.devtoolsWarningDismissBtn.addEventListener("click", () => els.devtoolsWarningModal.close());
  els.visibilityWarningDismissBtn.addEventListener("click", () => els.visibilityWarningModal.close());

  els.questionSearchInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      const id = resolveJumpQuestionId(els.questionSearchInput.value, test.questionIndex);
      if (id) jumpToQuestionId(id);
      els.questionSearchInput.value = "";
    }
  });

  bindArrowKeyNavigation(goPrev, goNext);

  // Android can silently exit and/or re-enter fullscreen across a
  // Home-button/Recent-Apps/lock-screen cycle — sometimes without this
  // page ever seeing a fullscreenchange event for every real transition
  // involved. None of these three events is itself proof that
  // fullscreen changed (visibility/focus prove nothing about
  // fullscreen) — each one is only a prompt to re-check the real
  // document.fullscreenElement via reconcileExamLifecycle(), which is
  // exactly what actually fixes the stale-lock/stale-dialog bug this
  // was added for. Registered once, here, alongside every other
  // bindEvents() listener (bindEvents itself only ever runs once per
  // page load — see init()) — never duplicated.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") reconcileExamLifecycle();
  });
  window.addEventListener("pageshow", () => reconcileExamLifecycle());
  window.addEventListener("focus", () => reconcileExamLifecycle());

  // Viewport-size gate (mobile-only exam) — resize covers a desktop
  // window being resized/devtools-emulated; orientationchange covers a
  // real phone being rotated (some browsers fire one but not promptly
  // fire a resize for the same rotation, so both are registered).
  // updateViewportGate() itself is fully idempotent, so no harm if both
  // fire for the same real change.
  window.addEventListener("resize", updateViewportGate);
  window.addEventListener("orientationchange", updateViewportGate);

  // Defensive supplement to requestFullscreenAndVerify()'s own reality-
  // check (document.fullscreenElement) — covers the rare case where a
  // browser fires this event after an async failure that the request's
  // own promise didn't clearly reject. Registered once, here, alongside
  // every other bindEvents() listener (bindEvents itself only ever runs
  // once per page load — see init()).
  document.addEventListener("fullscreenerror", () => {
    if (els.examStartNoticeModal.open) els.startExamError.hidden = false;
    if (els.fullscreenLockModal.open) els.fullscreenLockError.hidden = false;
  });

  window.addEventListener("beforeunload", (e) => {
    // Skipped once the exam has genuinely finished (allowUnload is only
    // ever set true right before the post-submit redirect to
    // result.html) — without this, the browser's native "leave site?"
    // popup fired even on a completely successful, expected finish,
    // which is confusing rather than protective. It still fires
    // correctly for every OTHER way of leaving mid-exam (closing the
    // tab, navigating away, refreshing) since allowUnload stays false
    // the entire rest of the time.
    if (allowUnload) return;
    e.preventDefault();
    e.returnValue = "";
  });
}

init();
