/**
 * resultPresets.js
 * Builds the `resultSettings` that go into an exported/published test
 * (read by the submit-attempt Edge Function for scoring and by
 * result.html for display).
 *
 *  - SKILLS tests (category starting with "SSW", or draft.resultStyle
 *    "skills"): score shown as a percentage 0–100 %, pass line taken
 *    from the test's own Pass marks (passMarks / totalMarks), skills
 *    wording in Japanese + English, and section names 学科試験 Theory /
 *    実技試験 Practical.
 *  - JFT tests (everything else, or draft.resultStyle "jft"): the
 *    admin's own resultSettings exactly as before — only missing section
 *    labels are filled in (from the section's title), so the result page
 *    never shows a raw id like "sec-theory".
 *
 * draft.resultStyle: "" / undefined = automatic (by category),
 * "skills" or "jft" = forced.
 */

/** JFT wording defaults (same text as js/loader.js / the Edge Function). */
const JFT_DEFAULT_TEXT = {
  titleJa: "試験の結果をお知らせします。",
  titleEn: "Your test results are as follows.",
  passedJa: "あなたは日本語能力水準に達しました。",
  passedEn: "You were assessed to have reached the required Japanese language proficiency level.",
  failedJa: "あなたは日本語能力水準には達していないと判定されました。",
  failedEn: "You were assessed to have not reached the required Japanese language proficiency level.",
};

const SKILLS_TEXT = {
  titleJa: "技能試験の結果をお知らせします。",
  titleEn: "Your skills test results are as follows.",
  passedJa: "合格です。技能水準に達しました。",
  passedEn: "You passed. You reached the required skill level.",
  failedJa: "不合格です。もう一度練習しましょう。",
  failedEn: "You did not reach the passing score yet. Keep practicing.",
};

/** Bilingual labels for the 4 classic JFT section ids. */
const JFT_SECTION_LABELS = {
  "sec-scripts": { ja: "文字と語彙", en: "Script and Vocabulary" },
  "sec-conversation": { ja: "会話と表現", en: "Conversation and Expression" },
  "sec-listening": { ja: "聴解", en: "Listening Comprehension" },
  "sec-reading": { ja: "読解", en: "Reading Comprehension" },
};

export function isSkillsTest(draft) {
  if (draft.resultStyle === "skills") return true;
  if (draft.resultStyle === "jft") return false;
  return /^\s*SSW\b/i.test(draft.categoryName || "");
}

/** Label for one section: skills names, known JFT ids, else the title itself. */
function labelForSection(section, skills) {
  const title = (section.title || "").trim();
  if (skills) {
    if (/theor|学科/i.test(title)) return { ja: "学科試験", en: "Theory" };
    if (/pract|実技/i.test(title)) return { ja: "実技試験", en: "Practical" };
  }
  if (JFT_SECTION_LABELS[section.id]) return { ...JFT_SECTION_LABELS[section.id] };
  return { ja: "", en: title || section.id };
}

/** Keep the admin's own text unless it's empty or still the JFT default. */
function pickText(current, key, skillsText) {
  const value = typeof current === "string" ? current.trim() : "";
  return value && value !== JFT_DEFAULT_TEXT[key] ? current : skillsText;
}

/**
 * @param {object} draft
 * @param {number} totalMarks - sum of marks of every question
 * @returns {object|null} resultSettings for the export document
 */
export function buildResultSettings(draft, totalMarks) {
  const base = draft.resultSettings ? JSON.parse(JSON.stringify(draft.resultSettings)) : null;
  const skills = isSkillsTest(draft);
  const sections = Array.isArray(draft.sections) ? draft.sections : [];

  const labels = { ...((base && base.sectionLabels) || {}) };
  sections.forEach((s) => {
    const existing = labels[s.id];
    const looksRawId = existing && (!existing.en || existing.en === s.id) && !existing.ja;
    if (skills) {
      // Skills: always the 学科試験 / 実技試験 names for Theory / Practical.
      const preset = labelForSection(s, true);
      if (!existing || looksRawId || /^(Theory|Practical)$/i.test(preset.en)) labels[s.id] = preset;
    } else if (!existing || looksRawId) {
      labels[s.id] = labelForSection(s, false);
    }
  });

  if (!skills) {
    if (!base && sections.length === 0) return null;
    return { ...(base || {}), sectionLabels: labels };
  }

  const passMarks = typeof draft.passMarks === "number" && draft.passMarks > 0 ? draft.passMarks : null;
  // Same rounding the Edge Function uses for the student's own score
  // (Math.round(raw / total * 100)), so a student who gets exactly
  // Pass marks always lands exactly on the pass line.
  const passingScore = passMarks && totalMarks > 0
    ? Math.min(100, Math.round((passMarks / totalMarks) * 100))
    : (base && typeof base.passingScore === "number" && base.passingScore <= 100 ? base.passingScore : 60);

  return {
    ...(base || {}),
    scoreMode: "percentage",
    minScore: 0,
    maxScore: 100,
    rawMin: 0,
    rawMax: null,
    finalMin: 0,
    finalMax: 100,
    passingScore,
    scoreUnit: "%",
    resultStyle: "skills",
    titleJa: pickText(base && base.titleJa, "titleJa", SKILLS_TEXT.titleJa),
    titleEn: pickText(base && base.titleEn, "titleEn", SKILLS_TEXT.titleEn),
    passedJa: pickText(base && base.passedJa, "passedJa", SKILLS_TEXT.passedJa),
    passedEn: pickText(base && base.passedEn, "passedEn", SKILLS_TEXT.passedEn),
    failedJa: pickText(base && base.failedJa, "failedJa", SKILLS_TEXT.failedJa),
    failedEn: pickText(base && base.failedEn, "failedEn", SKILLS_TEXT.failedEn),
    sectionLabels: labels,
  };
}
