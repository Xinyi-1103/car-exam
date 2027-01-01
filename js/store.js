// 本機學習進度與設定儲存（localStorage）
const STORAGE_KEY = "tw_car_exam_2026_v1";

function getDefaultExamDate() {
  const d = new Date();
  d.setDate(d.getDate() + 21);
  return d.toISOString().slice(0, 10);
}

function getTodayKey() {
  return new Date().toISOString().slice(0, 10);
}

const DEFAULT_STATE = {
  updatedAt: 0,
  examDate: getDefaultExamDate(),
  dailyGoal: 30,
  warmupIndex: 0,
  answeredTotal: 0,
  correctTotal: 0,
  dailyCounts: {},
  dailyPracticedIds: {},
  practicedIds: [],
  wrongIds: [],
  bookmarkIds: [],
  notes: {},
  examHistory: [],
  customQuestions: [],
};

export function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return structuredClone(DEFAULT_STATE);
    const parsed = JSON.parse(raw);
    return { ...structuredClone(DEFAULT_STATE), ...parsed };
  } catch {
    return structuredClone(DEFAULT_STATE);
  }
}

export function saveState(state, { touchTimestamp = true } = {}) {
  try {
    const payload = touchTimestamp ? { ...state, updatedAt: Date.now() } : state;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    window.dispatchEvent(new CustomEvent("exam-state-changed", { detail: payload }));
  } catch {
    // 忽略隱私模式或空間不足錯誤
  }
}

export function applySyncedState(remoteState) {
  const merged = { ...structuredClone(DEFAULT_STATE), ...remoteState };
  saveState(merged, { touchTimestamp: false });
  return merged;
}

export function recordPracticeAnswer(state, questionId, isCorrect) {
  const today = getTodayKey();
  const practicedIds = state.practicedIds.includes(questionId)
    ? state.practicedIds
    : [...state.practicedIds, questionId];

  const wrongIds = isCorrect
    ? state.wrongIds
    : Array.from(new Set([...state.wrongIds, questionId]));

  const prevDailyMap = state.dailyPracticedIds || {};
  const todayIds = Array.isArray(prevDailyMap[today]) ? prevDailyMap[today] : [];
  const alreadyCountedToday = todayIds.includes(questionId);

  // 只保留最近 30 天的每日已練習題號紀錄，避免資料肥大
  const nextDailyMap = {
    ...prevDailyMap,
    [today]: alreadyCountedToday ? todayIds : [...todayIds, questionId],
  };
  const dateKeys = Object.keys(nextDailyMap).sort();
  if (dateKeys.length > 30) {
    dateKeys.slice(0, dateKeys.length - 30).forEach((k) => delete nextDailyMap[k]);
  }

  const next = {
    ...state,
    answeredTotal: alreadyCountedToday ? state.answeredTotal : state.answeredTotal + 1,
    correctTotal:
      alreadyCountedToday ? state.correctTotal : state.correctTotal + (isCorrect ? 1 : 0),
    dailyCounts: {
      ...state.dailyCounts,
      [today]: (state.dailyCounts[today] || 0) + (alreadyCountedToday ? 0 : 1),
    },
    dailyPracticedIds: nextDailyMap,
    practicedIds,
    wrongIds,
  };
  saveState(next);
  return next;
}

export function recordExamResult(state, { total, correct, score, passed, durationSec, questionIds, wrongQuestionIds }) {
  const today = getTodayKey();
  const practicedSet = new Set([...state.practicedIds, ...questionIds]);
  const wrongSet = new Set([...state.wrongIds, ...wrongQuestionIds]);

  const entry = {
    id: `exam-${Date.now()}`,
    date: new Date().toLocaleString("zh-TW", {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    }),
    total,
    correct,
    score,
    passed,
    durationSec,
  };

  const next = {
    ...state,
    answeredTotal: state.answeredTotal + total,
    correctTotal: state.correctTotal + correct,
    dailyCounts: {
      ...state.dailyCounts,
      [today]: (state.dailyCounts[today] || 0) + total,
    },
    practicedIds: Array.from(practicedSet),
    wrongIds: Array.from(wrongSet),
    examHistory: [...state.examHistory, entry].slice(-20),
  };
  saveState(next);
  return next;
}

export function removeWrongId(state, questionId) {
  const next = {
    ...state,
    wrongIds: state.wrongIds.filter((id) => id !== questionId),
  };
  saveState(next);
  return next;
}

export function toggleWrongId(state, questionId) {
  const exists = state.wrongIds.includes(questionId);
  const wrongIds = exists
    ? state.wrongIds.filter((id) => id !== questionId)
    : [...state.wrongIds, questionId];
  const next = { ...state, wrongIds };
  saveState(next);
  return next;
}

export function clearWrongIds(state) {
  const next = { ...state, wrongIds: [] };
  saveState(next);
  return next;
}

export function addCustomQuestions(state, incomingQuestions, existingQuestions) {
  const existingStems = new Set(existingQuestions.map((q) => q.question.trim()));
  const uniqueNew = [];
  let duplicateCount = 0;

  incomingQuestions.forEach((q) => {
    const stem = q.question.trim();
    if (existingStems.has(stem)) {
      duplicateCount += 1;
    } else {
      existingStems.add(stem);
      uniqueNew.push(q);
    }
  });

  const next = {
    ...state,
    customQuestions: [...(state.customQuestions || []), ...uniqueNew],
  };
  saveState(next);
  return { nextState: next, addedCount: uniqueNew.length, duplicateCount };
}

export function clearCustomQuestions(state) {
  const next = { ...state, customQuestions: [] };
  saveState(next);
  return next;
}

export function exportBackupJson(state) {
  return JSON.stringify(
    {
      version: 1,
      exportedAt: new Date().toISOString(),
      data: state,
    },
    null,
    2
  );
}

export function importBackupJson(rawText) {
  const parsed = JSON.parse(rawText);
  const data = parsed?.data && typeof parsed.data === "object" ? parsed.data : parsed;
  if (!data || typeof data !== "object" || !("answeredTotal" in data)) {
    throw new Error("這不是有效的「路考筆記」進度備份檔案。");
  }
  const merged = { ...structuredClone(DEFAULT_STATE), ...data };
  saveState(merged);
  return merged;
}

export function toggleBookmark(state, questionId) {
  const exists = state.bookmarkIds.includes(questionId);
  const bookmarkIds = exists
    ? state.bookmarkIds.filter((id) => id !== questionId)
    : [...state.bookmarkIds, questionId];
  const next = { ...state, bookmarkIds };
  saveState(next);
  return next;
}

export function setQuestionNote(state, questionId, markdownText) {
  const notes = { ...(state.notes || {}) };
  const cleaned = String(markdownText || "").trim();
  if (cleaned) {
    notes[questionId] = cleaned;
  } else {
    delete notes[questionId];
  }
  const next = { ...state, notes };
  saveState(next);
  return next;
}

export function getTodayCount(state) {
  return state.dailyCounts[getTodayKey()] || 0;
}

export function getDaysUntilExam(examDateStr) {
  if (!examDateStr) return null;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const [y, m, d] = examDateStr.split("-").map(Number);
  if (!y || !m || !d) return null;
  const target = new Date(y, m - 1, d);
  return Math.ceil((target - today) / (1000 * 60 * 60 * 24));
}
