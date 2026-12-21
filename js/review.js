/**
 * review.js
 * Controller for review.html — displays every question with the student's
 * answer, correct answer, explanation, and supports filter + search.
 */
import { loadResult } from "./storage.js?v=10";
import { supabase } from "./supabaseClient.js?v=1";
import { requireAuth } from "./auth.js?v=6";
import { hidePageLoader, initThemeToggle, getQueryParam, initPinchZoom } from "./utils.js?v=6";
import { loadTest } from "./loader.js?v=9";
import { buildSharedBlock, buildQuestionBlock } from "./groupRenderer.js?v=12";
import { initContentProtection, initFullscreenGuard } from "./security.js?v=5";

const els = {
  darkModeToggle: document.getElementById("darkModeToggle"),
  reviewList: document.getElementById("reviewList"),
  reviewMain: document.querySelector(".review-main"),
  reviewProgressText: document.getElementById("reviewProgressText"),
  reviewPrevBtn: document.getElementById("reviewPrevBtn"),
  reviewNextBtn: document.getElementById("reviewNextBtn"),
  reviewFullscreenModal: document.getElementById("reviewFullscreenModal"),
  reviewFullscreenText: document.getElementById("reviewFullscreenText"),
  reviewFullscreenError: document.getElementById("reviewFullscreenError"),
  reviewFullscreenBtn: document.getElementById("reviewFullscreenBtn"),
  reviewZoomOutBtn: document.getElementById("reviewZoomOutBtn"),
  reviewZoomInBtn: document.getElementById("reviewZoomInBtn"),
  reviewZoomLevelText: document.getElementById("reviewZoomLevelText"),
  reviewZoomControls: document.getElementById("reviewZoomControls"),
};

let result = null;
let reviewFullscreenGuard = null;
let reviewPages = []; // see buildReviewPages() — one entry per GROUP, mirrors loader.js's own `pages`
let currentPageIndex = 0;

async function init() {
  initThemeToggle(els.darkModeToggle);

  const isAdminPreview = getQueryParam("adminPreview") === "1" || getQueryParam("preview") === "1";
  if (!isAdminPreview) {
    const profile = await requireAuth();
    if (!profile) return; // requireAuth() already redirected
  }

  const attemptId = getQueryParam("attemptId");
  result = attemptId ? await loadResultFromAttempt(attemptId) : loadResult();
  if (!result) {
    els.reviewList.innerHTML = `<div class="review-empty">No completed attempt found. Take a test first.</div>`;
    hidePageLoader();
    return;
  }

  bindEvents();
  await renderList();
  if (els.reviewMain) initContentProtection(els.reviewMain);
  applyReviewZoom();
  ensureReviewFullscreen();
  hidePageLoader();
}

async function loadResultFromAttempt(attemptId) {
  const { data, error } = await supabase.from("test_attempts").select("result").eq("id", attemptId).single();
  if (error || !data?.result) {
    console.error("review.loadResultFromAttempt failed", error);
    return null;
  }
  return data.result;
}

function bindEvents() {
  els.reviewFullscreenBtn.addEventListener("click", handleReviewFullscreenClick);
  els.reviewZoomOutBtn.addEventListener("click", zoomOutReview);
  els.reviewZoomInBtn.addEventListener("click", zoomInReview);
  els.reviewPrevBtn.addEventListener("click", goPrevPage);
  els.reviewNextBtn.addEventListener("click", goNextPage);
}

/* =========================================================
   FULLSCREEN REQUIREMENT — same reused UI pattern as exam.js's
   examFullscreenModal (own dialog/ids, "Review Mode" copy), built
   on the same shared initFullscreenGuard(). Applied unconditionally
   to every review view (including admin preview) rather than tied
   to the original test's per-test securitySettings, since the
   stored `result` object carries no such setting and this is a
   property of the REVIEW page itself, not the exam it came from.

   Unlike the exam page, review has no live security-event log to
   write to — the attempt is already submitted and immutable by the
   time a student is reviewing it, and there is no existing storage
   mechanism for a new "review fullscreen exited" event. Nothing is
   logged here; only the exam page's existing logging is preserved.
   ========================================================= */
function reviewFullscreenIsAvailable() {
  return document.fullscreenEnabled !== false && typeof document.documentElement.requestFullscreen === "function";
}

function openReviewFullscreenRequirement(isInitial) {
  els.reviewFullscreenText.textContent = isInitial
    ? "Fullscreen is required to view your answer review."
    : "Fullscreen is required to continue viewing your answer review.";
  els.reviewFullscreenBtn.textContent = isInitial ? "Enter Fullscreen" : "Return to Fullscreen";
  els.reviewFullscreenError.hidden = true;
  if (!els.reviewFullscreenModal.open) els.reviewFullscreenModal.showModal();
}

async function handleReviewFullscreenClick() {
  els.reviewFullscreenError.hidden = true;
  if (reviewFullscreenGuard) await reviewFullscreenGuard.requestFullscreen();
  if (document.fullscreenElement) {
    els.reviewFullscreenModal.close();
  } else {
    els.reviewFullscreenError.hidden = false;
  }
}

/** Called once the review content has been rendered — a browser/webview
 * without Fullscreen API support is never permanently blocked from a
 * requirement it has no way to satisfy. */
function ensureReviewFullscreen() {
  if (!reviewFullscreenIsAvailable()) return;
  reviewFullscreenGuard = initFullscreenGuard(() => openReviewFullscreenRequirement(false));
  if (!document.fullscreenElement) openReviewFullscreenRequirement(true);
}

/* =========================================================
   ZOOM — adaptive, same approach as exam.js: native browser
   pinch/page zoom is used whenever this page is NOT in Fullscreen
   API fullscreen (the viewport meta already permits it — see
   review.html). The application-level CSS-zoom system below (via
   the shared --exam-zoom custom property, scoped to .review-list
   in css/review.css) is used ONLY while fullscreen IS active,
   because Android Chrome/Firefox/Edge ignore the viewport meta's
   zoom settings entirely for the duration of Fullscreen API
   fullscreen — a real, still-current platform limitation, not
   something fixable via meta/CSS/JS alone. Note that fullscreen
   is required unconditionally on this page (see above), so in
   practice this page spends nearly all of its time in the
   fullscreen branch below — but the same document.fullscreenElement-
   driven check is used regardless, rather than assuming, so this
   still behaves correctly for a browser that can't support
   fullscreen at all (openReviewFullscreenRequirement's own
   fallback) or for the brief moment before it's granted.
   ========================================================= */
const REVIEW_ZOOM_LEVELS = [80, 90, 100, 110, 120, 130, 140, 150];
let reviewZoomLevel = 100;

function applyReviewZoom() {
  document.documentElement.style.setProperty("--exam-zoom", String(reviewZoomLevel / 100));
  els.reviewZoomLevelText.textContent = `${reviewZoomLevel}%`;
  els.reviewZoomOutBtn.disabled = reviewZoomLevel <= REVIEW_ZOOM_LEVELS[0];
  els.reviewZoomInBtn.disabled = reviewZoomLevel >= REVIEW_ZOOM_LEVELS[REVIEW_ZOOM_LEVELS.length - 1];
}
function zoomOutReview() {
  const idx = REVIEW_ZOOM_LEVELS.indexOf(reviewZoomLevel);
  if (idx > 0) {
    reviewZoomLevel = REVIEW_ZOOM_LEVELS[idx - 1];
    applyReviewZoom();
  }
}
function zoomInReview() {
  const idx = REVIEW_ZOOM_LEVELS.indexOf(reviewZoomLevel);
  if (idx < REVIEW_ZOOM_LEVELS.length - 1) {
    reviewZoomLevel = REVIEW_ZOOM_LEVELS[idx + 1];
    applyReviewZoom();
  }
}

// Two-finger pinch drives the exact same reviewZoomLevel/
// applyReviewZoom() the +/- buttons use — see utils.js's
// initPinchZoom. Only ever RUNNING while fullscreen is active
// (started/torn down below), same reasoning as exam.js.
let reviewPinchZoomHandle = null;

/** Same role as exam.js's updateZoomModeForFullscreen() — see there for the full rationale. */
function updateZoomModeForFullscreen() {
  const isFullscreen = !!document.fullscreenElement;
  if (els.reviewZoomControls) els.reviewZoomControls.hidden = !isFullscreen;
  if (isFullscreen) {
    if (!reviewPinchZoomHandle) {
      reviewPinchZoomHandle = initPinchZoom({
        getLevel: () => reviewZoomLevel,
        setLevel: (n) => { reviewZoomLevel = n; applyReviewZoom(); },
        levels: REVIEW_ZOOM_LEVELS,
      });
    }
  } else {
    if (reviewPinchZoomHandle) {
      reviewPinchZoomHandle.teardown();
      reviewPinchZoomHandle = null;
    }
    if (reviewZoomLevel !== 100) {
      reviewZoomLevel = 100;
      applyReviewZoom();
    }
  }
}
document.addEventListener("fullscreenchange", updateZoomModeForFullscreen);
updateZoomModeForFullscreen();

/**
 * REVIEW = THE EXAM, READ-ONLY.
 *
 * Each review page is rendered with the exact same shared renderer the
 * live exam uses (groupRenderer.js's buildSharedBlock + buildQuestionBlock),
 * so passages, listening audio, conversations, images, cards and option
 * styling look identical to what the student saw during the test. A
 * page is one GROUP, same as the exam: a standalone question is a
 * 1-question page, a passage/listening/conversation group shows all its
 * questions together on one scrolling page.
 *
 * Where the page structure comes from, in order of preference:
 *   1. The real test content (loader.js's `pages`) — exact group
 *      boundaries and shared blocks, including conversation text that
 *      stored results never carried. Only trusted if EVERY stored answer
 *      matches a question in it; if the test was edited/republished
 *      since this attempt, it silently falls through to #2 rather than
 *      showing a mismatched review.
 *   2. The stored result itself (`result.answers`), regrouped — see
 *      buildPagesFromAnswers().
 * The student's answer, the correct answer and the explanation ALWAYS
 * come from the stored attempt, never from current test content.
 */
async function buildReviewPages(answers) {
  return (await buildPagesFromTest(answers)) || buildPagesFromAnswers(answers);
}

async function buildPagesFromTest(answers) {
  if (!result?.testId) return null;
  try {
    const test = await loadTest(result.testId);
    const answerById = new Map();
    answers.forEach((a) => a.questionId && answerById.set(a.questionId, a));
    if (answerById.size !== answers.length) return null; // some answers lack an id — can't match reliably

    let matched = 0;
    const pages = [];
    test.pages.forEach((group) => {
      const items = [];
      group.questions.forEach((q) => {
        const answer = answerById.get(q.id);
        if (!answer) return;
        const entry = test.questionIndex.find((e) => e.id === q.id);
        matched += 1;
        items.push({ q, order: entry ? entry.order : matched, answer });
      });
      if (items.length) pages.push({ group, items });
    });
    if (matched !== answers.length) return null; // test changed since this attempt
    return pages;
  } catch (err) {
    console.warn("review: could not load test content, using stored answers instead", err);
    return null;
  }
}

/**
 * Fallback: rebuild pages from the flat stored answers. The stored result
 * has no group id, only each answer's groupType plus whichever shared
 * fields (passage/audio/image) it carries — and detailedAnswers is
 * written in strict section→group→question order (submit-attempt/
 * index.ts), so one group's questions are always consecutive. A
 * "single" answer is always its own page; for any other groupType,
 * consecutive answers sharing groupType + passage + audio + image +
 * section are one page.
 *
 * KNOWN LIMITATIONS (fallback only): two different back-to-back groups of
 * one type that happen to share identical passage/audio/image would be
 * merged into one page, and conversation text (not stored in results)
 * can't be shown. No answer data is ever lost or altered by either.
 */
function buildPagesFromAnswers(answers) {
  const pages = [];
  let current = null;
  answers.forEach((answer, index) => {
    const isGrouped = answer.groupType && answer.groupType !== "single";
    const key = isGrouped
      ? [answer.groupType, answer.passage || "", answer.audioUrl || "", answer.imageUrl || "", answer.sectionTitle || ""].join("|")
      : null;

    const q = {
      id: answer.questionId || `review-q-${index}`,
      question: answer.question,
      options: answer.options || [],
      marks: answer.marks,
      imageUrl: isGrouped ? answer.imageUrl : undefined,
      audioUrl: isGrouped ? answer.audioUrl : undefined,
    };
    const item = { q, order: answer.order ?? index + 1, answer };

    if (isGrouped && current && current.key === key) {
      current.items.push(item);
    } else {
      current = {
        key,
        group: {
          type: answer.groupType || "single",
          title: "",
          passageText: answer.passage || "",
          imageUrl: isGrouped ? null : answer.imageUrl,
          audioUrl: isGrouped ? null : answer.audioUrl,
          sectionTitle: answer.sectionTitle,
        },
        items: [item],
      };
      pages.push(current);
    }
  });
  return pages;
}

async function renderList() {
  if (!result.answers || result.answers.length === 0) {
    els.reviewList.innerHTML = `<div class="review-empty">No questions found for this attempt.</div>`;
    els.reviewProgressText.textContent = "";
    els.reviewPrevBtn.disabled = true;
    els.reviewNextBtn.disabled = true;
    return;
  }

  reviewPages = await buildReviewPages(result.answers);
  currentPageIndex = 0;
  renderCurrentPage();
}

function renderCurrentPage() {
  const page = reviewPages[currentPageIndex];
  if (!page) return;

  els.reviewList.innerHTML = "";

  const sectionTitle = page.group.sectionTitle || page.items[0].answer.sectionTitle;
  if (sectionTitle) {
    const label = document.createElement("div");
    label.className = "review-section-label";
    label.textContent = sectionTitle;
    els.reviewList.appendChild(label);
  }

  const sharedBlock = buildSharedBlock(page.group);
  if (sharedBlock) els.reviewList.appendChild(sharedBlock);

  const list = document.createElement("div");
  list.className = "question-block-list";
  page.items.forEach(({ q, order, answer }) => {
    // Everything about the ATTEMPT (wording shown, options, right answer,
    // explanation, marks) comes from what was stored when it was
    // submitted; only media falls back to the live content, since older
    // stored results predate per-question media being saved.
    const reviewQ = {
      ...q,
      text: undefined,
      question: answer.question ?? q.question ?? q.text,
      options: answer.options ?? q.options,
      correctOption: answer.correctOption,
      explanation: answer.explanation,
      marks: answer.marks ?? q.marks,
      imageUrl: q.imageUrl || answer.imageUrl || undefined,
      audioUrl: q.audioUrl || answer.audioUrl || undefined,
    };
    const group = page.group.type === "single"
      ? { ...page.group, imageUrl: page.group.imageUrl || answer.imageUrl, audioUrl: page.group.audioUrl || answer.audioUrl }
      : page.group;
    const card = buildQuestionBlock(reviewQ, order, group, { readOnly: true });
    decorateReviewCard(card, answer);
    list.appendChild(card);
  });
  els.reviewList.appendChild(list);

  updateReviewNav();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

/**
 * buildQuestionBlock's readOnly mode only knows "mark the correct option";
 * a review also has to show what the student picked. Layered on top here
 * (rather than changing the shared renderer, which the exam and admin
 * preview also use): a Correct/Wrong/Skipped pill in the card header,
 * green for the right option, red for a wrong pick, plus a text tag so
 * colour is never the only signal.
 */
function decorateReviewCard(card, answer) {
  const given = answer.givenOption ?? null;
  const status = given === null ? "skipped" : answer.isCorrect ? "correct" : "wrong";
  const statusLabel = given === null ? "Skipped" : answer.isCorrect ? "Correct" : "Wrong";

  const pill = document.createElement("span");
  pill.className = `review-item-badge ${status}`;
  pill.textContent = statusLabel;
  const actions = card.querySelector(".question-header-actions");
  if (actions) actions.insertBefore(pill, actions.firstChild);

  card.querySelectorAll(".option-item").forEach((item) => {
    const input = item.querySelector("input");
    // The radio's value is the original option string; the label's text
    // can differ once furigana (<ruby>) is applied, so never match on it.
    const labelText = input?.value ?? item.querySelector("label")?.textContent ?? "";
    const isCorrectOption = labelText === answer.correctOption;
    const isGivenOption = given !== null && labelText === given;

    item.classList.remove("selected"); // readOnly mode pre-marks the correct one as "selected"
    if (input) input.checked = isGivenOption;

    let tag = "";
    if (isCorrectOption) {
      item.classList.add("review-correct");
      tag = isGivenOption ? "Your Answer · Correct" : "Correct Answer";
    } else if (isGivenOption) {
      item.classList.add("review-wrong");
      tag = "Your Answer";
    }
    if (tag) {
      const tagEl = document.createElement("span");
      tagEl.className = "review-option-tag";
      tagEl.textContent = tag;
      item.appendChild(tagEl);
    }
  });
}

function updateReviewNav() {
  const page = reviewPages[currentPageIndex];
  const first = page.items[0].order;
  const last = page.items[page.items.length - 1].order;
  const totalQuestions = result.answers.length;
  els.reviewProgressText.textContent = first === last
    ? `Question ${first} of ${totalQuestions}`
    : `Questions ${first}-${last} of ${totalQuestions}`;

  els.reviewPrevBtn.disabled = currentPageIndex === 0;
  els.reviewNextBtn.disabled = currentPageIndex === reviewPages.length - 1;
}

function goPrevPage() {
  if (currentPageIndex === 0) return;
  currentPageIndex -= 1;
  renderCurrentPage();
}

function goNextPage() {
  if (currentPageIndex >= reviewPages.length - 1) return;
  currentPageIndex += 1;
  renderCurrentPage();
}

init();
