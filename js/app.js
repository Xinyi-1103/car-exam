import { BUILTIN_QUESTIONS, CATEGORIES } from "./questions.js";
import { renderSignMarkup } from "./signs.js";
import { renderMarkdown } from "./markdown.js?v=20260701";
import {
  loadSyncConfig,
  clearSyncConfig,
  connectAndSync,
  pullFromGist,
  pushToGist,
} from "./sync.js";
import {
  loadState,
  saveState,
  applySyncedState,
  recordPracticeAnswer,
  recordExamResult,
  removeWrongId,
  toggleWrongId,
  clearWrongIds,
  exportBackupJson,
  importBackupJson,
  toggleBookmark,
  setQuestionNote,
  getTodayCount,
  getDaysUntilExam,
} from "./store.js?v=20260629";

let appState = loadState();
let officialQuestions = [];
let hazardVideoQuestions = [];

// Warmup state (Dashboard)
let warmupIndex = Number(appState.warmupIndex) || 0;
let warmupSelected = null;

// Practice mode state
let practiceCategory = "全部";
let practiceShuffle = false;
let practiceUnpracticedOnly = false;
let practiceList = [];
let practiceIndex = 0;
let practiceAnswers = {};
let practiceSessionCorrect = 0;
let practiceSessionWrong = 0;

// Mock Exam state
let examSession = null; // { modeLabel, questions, answers, flagged, currentIndex, totalSec, remainSec, startedAt, timerId }
let lastExamReview = null; // { questions, answers, score, correct, total, passed, durationSec, filterMode }

// Wrong Book drill state
let wrongDrill = null; // { ids, index, selected }
let wrongDrillShowNote = true;

// Cloud sync state
let syncCfg = loadSyncConfig();
let syncDebounceTimer = null;
let isApplyingRemote = false;

const VALID_TABS = ["dashboard", "practice", "exam", "bank", "sync"];

function getAllQuestions() {
  const base =
    officialQuestions.length > 0
      ? [...officialQuestions, ...hazardVideoQuestions]
      : BUILTIN_QUESTIONS.filter((q) => q.type !== "scenario");
  return [...base, ...(appState.customQuestions || [])];
}

function getYoutubeEmbedUrl(url) {
  if (!url) return null;
  const m = url.match(/(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/);
  return m ? `https://www.youtube-nocookie.com/embed/${m[1]}?rel=0` : null;
}

function buildVideoMarkup(videoUrl) {
  const yt = getYoutubeEmbedUrl(videoUrl);
  if (yt) {
    return `<div class="video-stage"><iframe src="${yt}" title="危險感知情境影片" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe></div>`;
  }
  return `<div class="video-stage"><video controls playsinline preload="metadata" src="${videoUrl}">您的瀏覽器不支援影片播放。</video></div>`;
}

function getExplanationText(q) {
  if (q.explanation) return q.explanation;
  const numPart = q.number ? `公路局官方題庫第 ${q.number} 題（${q.category}）。` : `分類：${q.category}。`;
  return `${numPart}正確答案為選項 ${q.answer + 1}：${q.options[q.answer]}`;
}

function renderMediaStage(stageEl, q) {
  if (!stageEl) return;
  if (q.video) {
    stageEl.innerHTML = buildVideoMarkup(q.video);
    stageEl.className = "";
    stageEl.hidden = false;
  } else if (q.requiresVideo && !q.video) {
    stageEl.innerHTML = `<div class="video-missing-notice">此危險感知題需要搭配官方影片檔才能作答，請將影片放入專案的 videos/ 資料夾或設定影片網址。</div>`;
    stageEl.className = "";
    stageEl.hidden = false;
  } else if (q.image) {
    const imgs = [q.image, ...(q.extraImages || [])];
    stageEl.className = "sign-stage";
    stageEl.innerHTML = imgs
      .map((src) => `<img class="question-img" src="${src}" alt="題目圖示" loading="lazy">`)
      .join("");
    stageEl.hidden = false;
  } else if (q.signKey) {
    stageEl.className = "sign-stage";
    stageEl.innerHTML = renderSignMarkup(q.signKey);
    stageEl.hidden = false;
  } else {
    stageEl.className = "sign-stage";
    stageEl.innerHTML = "";
    stageEl.hidden = true;
  }
}

function appendOptionContent(btn, q, idx, optText) {
  const keySpan = document.createElement("span");
  keySpan.className = "option-btn__key";
  keySpan.textContent = String(idx + 1);
  btn.appendChild(keySpan);

  if (q.optionImages && q.optionImages[idx]) {
    const img = document.createElement("img");
    img.className = "option-img";
    img.src = q.optionImages[idx];
    img.alt = `選項 ${idx + 1} 圖示`;
    img.loading = "lazy";
    btn.appendChild(img);
  } else {
    const textSpan = document.createElement("span");
    textSpan.textContent = optText;
    btn.appendChild(textSpan);
  }
}

function mountNoteWidget(containerEl, questionId) {
  if (!containerEl) return;
  let editing = false;
  let draft = (appState.notes && appState.notes[questionId]) || "";

  function render() {
    const saved = (appState.notes && appState.notes[questionId]) || "";
    containerEl.innerHTML = "";

    const box = document.createElement("div");
    box.className = "note-box";

    if (!editing) {
      if (saved) {
        const head = document.createElement("div");
        head.className = "note-box__head";
        head.innerHTML = `<span class="note-box__label">個人考點筆記</span>`;
        const editBtn = document.createElement("button");
        editBtn.type = "button";
        editBtn.className = "btn btn--ghost";
        editBtn.textContent = "編輯筆記";
        editBtn.addEventListener("click", () => {
          draft = saved;
          editing = true;
          render();
        });
        head.appendChild(editBtn);

        const mdDiv = document.createElement("div");
        mdDiv.className = "note-markdown";
        mdDiv.innerHTML = renderMarkdown(saved);

        box.append(head, mdDiv);
      } else {
        const addBtn = document.createElement("button");
        addBtn.type = "button";
        addBtn.className = "btn btn--ghost";
        addBtn.textContent = "＋ 新增個人筆記（支援 Markdown）";
        addBtn.addEventListener("click", () => {
          draft = "";
          editing = true;
          render();
        });
        box.appendChild(addBtn);
      }
      containerEl.appendChild(box);
      return;
    }

    // 雙欄即時預覽編輯模式（左編輯／右預覽，窄螢幕自動改為上下並排）
    const editor = document.createElement("div");
    editor.className = "note-editor";

    const topHint = document.createElement("span");
    topHint.className = "note-box__label";
    topHint.textContent = "編輯個人筆記（按 Tab 縮排、Shift+Tab 反縮排，或點下方快捷按鈕）";
    editor.appendChild(topHint);

    const toolbar = document.createElement("div");
    toolbar.className = "note-toolbar";

    const split = document.createElement("div");
    split.className = "note-split";

    // 左欄：輸入框
    const leftPane = document.createElement("div");
    leftPane.className = "note-pane";
    const leftTitle = document.createElement("span");
    leftTitle.className = "note-pane__title";
    leftTitle.textContent = "Markdown 編輯";
    const textarea = document.createElement("textarea");
    textarea.className = "textarea note-textarea";
    textarea.value = draft;
    textarea.placeholder =
      "# 主標題\n## 次標題\n- **黃線**：==可臨停 3 分鐘==\n  - 晚間 8 點至隔日 7 點可停車\n| 標線 | 規定 |\n| --- | --- |\n| 黃線 | 禁止停車 |";
    leftPane.append(leftTitle, textarea);

    // 右欄：即時預覽
    const rightPane = document.createElement("div");
    rightPane.className = "note-pane";
    const rightTitle = document.createElement("span");
    rightTitle.className = "note-pane__title";
    rightTitle.textContent = "即時預覽";
    const previewDiv = document.createElement("div");
    previewDiv.className = "note-markdown";
    const updatePreview = () => {
      previewDiv.innerHTML = draft.trim()
        ? renderMarkdown(draft)
        : `<span class="hint-text">在左側輸入 Markdown 語法，這裡會即時顯示排版結果…</span>`;
    };
    updatePreview();
    rightPane.append(rightTitle, previewDiv);

    const syncDraftFromTextarea = () => {
      draft = textarea.value;
      updatePreview();
    };

    const wrapSelection = (before, after, fallback = "文字") => {
      const start = textarea.selectionStart;
      const end = textarea.selectionEnd;
      const selected = textarea.value.slice(start, end) || fallback;
      textarea.setRangeText(`${before}${selected}${after}`, start, end, "select");
      textarea.focus();
      syncDraftFromTextarea();
    };

    const prefixCurrentLines = (prefix) => {
      const start = textarea.selectionStart;
      const end = textarea.selectionEnd;
      const val = textarea.value;
      const lineStart = val.lastIndexOf("\n", start - 1) + 1;
      const lineEndIdx = val.indexOf("\n", end);
      const lineEnd = lineEndIdx === -1 ? val.length : lineEndIdx;
      const block = val.slice(lineStart, lineEnd);
      const updated = block
        .split("\n")
        .map((ln) => `${prefix}${ln}`)
        .join("\n");
      textarea.setRangeText(updated, lineStart, lineEnd, "end");
      textarea.focus();
      syncDraftFromTextarea();
    };

    const outdentCurrentLines = () => {
      const start = textarea.selectionStart;
      const end = textarea.selectionEnd;
      const val = textarea.value;
      const lineStart = val.lastIndexOf("\n", start - 1) + 1;
      const lineEndIdx = val.indexOf("\n", end);
      const lineEnd = lineEndIdx === -1 ? val.length : lineEndIdx;
      const block = val.slice(lineStart, lineEnd);
      const updated = block
        .split("\n")
        .map((ln) => ln.replace(/^(\t|  | )/, ""))
        .join("\n");
      textarea.setRangeText(updated, lineStart, lineEnd, "end");
      textarea.focus();
      syncDraftFromTextarea();
    };

    const insertSnippet = (snippet) => {
      const start = textarea.selectionStart;
      const end = textarea.selectionEnd;
      const needNewline = start > 0 && textarea.value[start - 1] !== "\n" ? "\n" : "";
      textarea.setRangeText(`${needNewline}${snippet}`, start, end, "end");
      textarea.focus();
      syncDraftFromTextarea();
    };

    const toolDefs = [
      { label: "H1", action: () => prefixCurrentLines("# ") },
      { label: "H2", action: () => prefixCurrentLines("## ") },
      { label: "H3", action: () => prefixCurrentLines("### ") },
      { label: "粗體", action: () => wrapSelection("**", "**", "重點") },
      { label: "螢光筆", action: () => wrapSelection("==", "==", "必考重點") },
      { label: "清單", action: () => prefixCurrentLines("- ") },
      { label: "待辦", action: () => prefixCurrentLines("- [ ] ") },
      { label: "縮排", action: () => prefixCurrentLines("  ") },
      { label: "反縮排", action: () => outdentCurrentLines() },
      { label: "引言", action: () => prefixCurrentLines("> ") },
      {
        label: "表格",
        action: () => insertSnippet("| 項目 | 規定 |\n| --- | --- |\n| 內容 | 說明 |\n"),
      },
    ];

    toolDefs.forEach((tool) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "note-tool-btn";
      b.textContent = tool.label;
      b.addEventListener("click", tool.action);
      toolbar.appendChild(b);
    });

    textarea.addEventListener("input", syncDraftFromTextarea);
    textarea.addEventListener("keydown", (e) => {
      if (e.key === "Tab") {
        e.preventDefault();
        if (e.shiftKey) outdentCurrentLines();
        else prefixCurrentLines("  ");
      }
    });

    editor.appendChild(toolbar);
    split.append(leftPane, rightPane);
    editor.appendChild(split);

    const actions = document.createElement("div");
    actions.className = "note-editor__actions";
    const hint = document.createElement("span");
    hint.className = "hint-text";
    hint.textContent = "清空內容並儲存即可刪除筆記；會自動同步至雲端。";

    const btnGroup = document.createElement("div");
    btnGroup.className = "nav-btn-group";
    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "btn btn--ghost";
    cancelBtn.textContent = "取消";
    cancelBtn.addEventListener("click", () => {
      editing = false;
      render();
    });

    const saveBtn = document.createElement("button");
    saveBtn.type = "button";
    saveBtn.className = "btn btn--primary";
    saveBtn.textContent = "儲存筆記";
    saveBtn.addEventListener("click", () => {
      appState = setQuestionNote(appState, questionId, draft);
      editing = false;
      render();
    });

    btnGroup.append(cancelBtn, saveBtn);
    actions.append(hint, btnGroup);
    editor.appendChild(actions);

    box.appendChild(editor);
    containerEl.appendChild(box);
    setTimeout(() => textarea.focus(), 0);
  }

  render();
}

function getQuestionMap() {
  const map = new Map();
  getAllQuestions().forEach((q) => map.set(q.id, q));
  return map;
}

function shuffleArray(items) {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function formatTimeMMSS(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const mm = String(Math.floor(s / 60)).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  return `${mm}:${ss}`;
}

function getTabFromHash() {
  const hash = window.location.hash.replace("#", "").trim();
  return VALID_TABS.includes(hash) ? hash : "dashboard";
}

function switchTab(tabName) {
  const activeTab = VALID_TABS.includes(tabName) ? tabName : "dashboard";
  if (window.location.hash !== `#${activeTab}`) {
    history.replaceState(null, "", `#${activeTab}`);
  }

  document.querySelectorAll(".nav-tab").forEach((btn) => {
    const isCurrent = btn.dataset.tab === activeTab;
    btn.setAttribute("aria-selected", String(isCurrent));
  });

  document.querySelectorAll(".view-panel[data-panel]").forEach((panel) => {
    panel.hidden = panel.dataset.panel !== activeTab;
  });

  if (activeTab === "practice") {
    renderCategoryChips();
    renderPracticeQuestion();
  } else if (activeTab === "exam") {
    renderExamView();
  } else if (activeTab === "bank") {
    renderWrongBook();
  } else if (activeTab === "sync") {
    renderSyncStatus();
  }
}

/* ==================== Dashboard ==================== */

function renderStats() {
  const days = getDaysUntilExam(appState.examDate);
  const todayCount = getTodayCount(appState);
  const goal = Math.max(1, Number(appState.dailyGoal) || 30);
  const ratio = Math.min(1, todayCount / goal);

  const chipEl = document.getElementById("topbar-countdown");
  if (days === null) {
    chipEl.innerHTML = `尚未設定考試日`;
  } else if (days > 0) {
    chipEl.innerHTML = `距離考試 <strong>${days}</strong> 天`;
  } else if (days === 0) {
    chipEl.innerHTML = `<strong>今天考試</strong>，加油`;
  } else {
    chipEl.innerHTML = `考試日已過 ${Math.abs(days)} 天`;
  }

  const numEl = document.getElementById("countdown-days");
  const unitEl = document.getElementById("countdown-unit");
  if (days === null) {
    numEl.textContent = "0";
    unitEl.textContent = "請先選擇預計考試日期";
  } else if (days > 0) {
    numEl.textContent = String(days);
    unitEl.textContent = "天後上考場（目標穩定 92 分以上）";
  } else if (days === 0) {
    numEl.textContent = "0";
    unitEl.textContent = "今天就是筆試日，保持冷靜仔細審題";
  } else {
    numEl.textContent = "0";
    unitEl.textContent = "可重新設定新的考試日期";
  }

  document.getElementById("daily-progress-text").textContent = `${todayCount} / ${goal} 題`;
  document.getElementById("daily-progress-fill").style.transform = `scaleX(${ratio})`;

  const dateInput = document.getElementById("exam-date-input");
  const goalSelect = document.getElementById("daily-goal-select");
  if (dateInput.value !== appState.examDate) dateInput.value = appState.examDate;
  if (String(goalSelect.value) !== String(goal)) goalSelect.value = String(goal);

  document.getElementById("stat-answered").textContent = String(appState.answeredTotal);
  const acc =
    appState.answeredTotal > 0
      ? `${Math.round((appState.correctTotal / appState.answeredTotal) * 100)}%`
      : "尚無";
  document.getElementById("stat-accuracy").textContent = acc;
  document.getElementById("stat-wrong").textContent = String(appState.wrongIds.length);
  document.getElementById("nav-wrong-badge").textContent = String(appState.wrongIds.length);

  const lastExam = appState.examHistory[appState.examHistory.length - 1];
  document.getElementById("stat-last-exam").textContent = lastExam
    ? `${lastExam.score} 分`
    : "尚未測驗";
}

function renderWarmupQuestion() {
  const all = getAllQuestions();
  const q = all[warmupIndex % all.length];
  document.getElementById("warmup-category").textContent = q.category;
  document.getElementById("warmup-counter").textContent = q.number
    ? `官方第 ${q.number} 題 / 共 ${all.length} 題`
    : `暖身題 ${warmupIndex + 1} / ${all.length}`;
  renderMediaStage(document.getElementById("warmup-sign-stage"), q);
  document.getElementById("warmup-stem").textContent = q.question;

  const listEl = document.getElementById("warmup-options");
  listEl.innerHTML = "";

  q.options.forEach((optText, idx) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "option-btn";
    btn.disabled = warmupSelected !== null;

    if (warmupSelected !== null) {
      if (idx === q.answer) btn.classList.add("is-correct");
      else if (idx === warmupSelected && idx !== q.answer) btn.classList.add("is-wrong");
    }

    appendOptionContent(btn, q, idx, optText);
    btn.addEventListener("click", () => handleWarmupAnswer(idx));
    listEl.appendChild(btn);
  });

  const expBox = document.getElementById("warmup-explanation");
  const wrongToggleBtn = document.getElementById("warmup-wrong-toggle-btn");
  if (warmupSelected !== null) {
    const isCorrect = warmupSelected === q.answer;
    const inWrongBook = appState.wrongIds.includes(q.id);
    document.getElementById("warmup-exp-title").textContent = isCorrect
      ? `答對了！正確答案為選項 ${q.answer + 1}`
      : `答錯了，正確答案為選項 ${q.answer + 1}（已自動收錄至錯題本）`;
    document.getElementById("warmup-exp-body").textContent = getExplanationText(q);
    wrongToggleBtn.textContent = inWrongBook ? "已收錄於錯題本（點擊移出）" : "猜對的？手動加入錯題本";
    mountNoteWidget(document.getElementById("warmup-note-slot"), q.id);
    expBox.hidden = false;
  } else {
    document.getElementById("warmup-note-slot").innerHTML = "";
    expBox.hidden = true;
  }

  document.getElementById("warmup-prev-btn").disabled = warmupIndex === 0;
}

function handleWarmupAnswer(idx) {
  if (warmupSelected !== null) return;
  const all = getAllQuestions();
  const q = all[warmupIndex % all.length];
  warmupSelected = idx;
  const nextIdx = (warmupIndex + 1) % all.length;
  const latestFrontier = Math.max(Number(appState.warmupIndex) || 0, nextIdx);
  appState = recordPracticeAnswer(
    { ...appState, warmupIndex: latestFrontier },
    q.id,
    idx === q.answer
  );
  renderStats();
  renderWarmupQuestion();
}

function prevWarmupQuestion() {
  if (warmupIndex <= 0) return;
  warmupIndex -= 1;
  warmupSelected = null;
  // 返回上一題不覆蓋最新進度 appState.warmupIndex，重開網站時仍從最新進度繼續
  renderWarmupQuestion();
}

function nextWarmupQuestion() {
  const all = getAllQuestions();
  warmupIndex = (warmupIndex + 1) % all.length;
  warmupSelected = null;
  if (warmupIndex > (Number(appState.warmupIndex) || 0)) {
    appState = { ...appState, warmupIndex };
    saveState(appState);
  }
  renderWarmupQuestion();
}

/* ==================== Practice Mode ==================== */

function rebuildPracticeList(resetSession = true) {
  const all = getAllQuestions();
  let filtered = all;

  if (practiceCategory === "已收藏") {
    filtered = all.filter((q) => appState.bookmarkIds.includes(q.id));
  } else if (practiceCategory === "圖示標誌題") {
    filtered = all.filter((q) => Boolean(q.image || q.optionImages || q.signKey));
  } else if (practiceCategory !== "全部") {
    filtered = all.filter((q) => q.category === practiceCategory);
  }

  if (practiceUnpracticedOnly) {
    filtered = filtered.filter((q) => !appState.practicedIds.includes(q.id));
  }

  practiceList = practiceShuffle ? shuffleArray(filtered) : filtered;
  practiceIndex = 0;

  if (resetSession) {
    practiceAnswers = {};
    practiceSessionCorrect = 0;
    practiceSessionWrong = 0;
  }

  renderCategoryChips();
  renderPracticeQuestion();
}

function renderCategoryChips() {
  const container = document.getElementById("practice-category-chips");
  const all = getAllQuestions();
  const allCats = Array.from(new Set(all.map((q) => q.category)));
  const signCount = all.filter((q) => Boolean(q.image || q.optionImages || q.signKey)).length;
  const chipDefs = [
    { key: "全部", label: "全部題目", count: all.length },
    ...allCats.map((cat) => ({
      key: cat,
      label: cat,
      count: all.filter((q) => q.category === cat).length,
    })),
    { key: "圖示標誌題", label: "圖示標誌題", count: signCount },
    { key: "已收藏", label: "已收藏", count: appState.bookmarkIds.length },
  ];

  container.innerHTML = "";
  chipDefs.forEach((def) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "chip";
    btn.setAttribute("aria-pressed", String(practiceCategory === def.key));
    btn.innerHTML = `<span>${def.label}</span><span class="chip__count">${def.count}</span>`;
    btn.addEventListener("click", () => {
      practiceCategory = def.key;
      rebuildPracticeList(true);
    });
    container.appendChild(btn);
  });
}

function renderPracticeQuestion() {
  const cardEl = document.getElementById("practice-question-card");
  const emptyEl = document.getElementById("practice-empty-state");

  document.getElementById("practice-session-correct").textContent = String(practiceSessionCorrect);
  document.getElementById("practice-session-wrong").textContent = String(practiceSessionWrong);

  if (practiceList.length === 0) {
    cardEl.hidden = true;
    emptyEl.hidden = false;
    document.getElementById("practice-progress-label").textContent = "0 / 0";
    document.getElementById("practice-progress-fill").style.transform = "scaleX(0)";

    if (practiceCategory === "已收藏") {
      document.getElementById("practice-empty-title").textContent = "還沒有收藏任何題目";
      document.getElementById("practice-empty-desc").textContent =
        "刷題時點擊右上角「收藏」或按鍵盤 B 鍵，就能把容易搞混的題目加入個人筆記。";
    } else if (practiceUnpracticedOnly) {
      document.getElementById("practice-empty-title").textContent = "這個分類的題目都已經練習過了！";
      document.getElementById("practice-empty-desc").textContent =
        "取消勾選「只看未練習題目」即可重新複習，或切換其他分類繼續刷題。";
    } else {
      document.getElementById("practice-empty-title").textContent = "目前篩選條件沒有符合的題目";
      document.getElementById("practice-empty-desc").textContent = "請切換分類或重置篩選條件。";
    }
    return;
  }

  cardEl.hidden = false;
  emptyEl.hidden = true;

  const q = practiceList[practiceIndex];
  const selected = practiceAnswers[q.id] ?? null;
  const total = practiceList.length;

  document.getElementById("practice-progress-label").textContent = `${practiceIndex + 1} / ${total}`;
  document.getElementById("practice-progress-fill").style.transform = `scaleX(${(practiceIndex + 1) / total})`;

  document.getElementById("practice-category-tag").textContent = q.category;
  document.getElementById("practice-scenario-tag").hidden = q.type !== "scenario";
  document.getElementById("practice-counter-tag").textContent = `第 ${practiceIndex + 1} / ${total} 題`;

  const isBookmarked = appState.bookmarkIds.includes(q.id);
  const bmBtn = document.getElementById("practice-bookmark-btn");
  bmBtn.setAttribute("aria-pressed", String(isBookmarked));
  document.getElementById("practice-bookmark-label").textContent = isBookmarked ? "已收藏" : "收藏";

  renderMediaStage(document.getElementById("practice-sign-stage"), q);

  document.getElementById("practice-stem").textContent = q.question;

  const optContainer = document.getElementById("practice-options");
  optContainer.innerHTML = "";

  q.options.forEach((optText, idx) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "option-btn";
    btn.disabled = selected !== null;

    if (selected !== null) {
      if (idx === q.answer) btn.classList.add("is-correct");
      else if (idx === selected && idx !== q.answer) btn.classList.add("is-wrong");
    }

    appendOptionContent(btn, q, idx, optText);
    btn.addEventListener("click", () => handlePracticeAnswer(idx));
    optContainer.appendChild(btn);
  });

  const expBox = document.getElementById("practice-explanation");
  const practiceWrongBtn = document.getElementById("practice-wrong-toggle-btn");
  if (selected !== null) {
    const isCorrect = selected === q.answer;
    const inWrongBook = appState.wrongIds.includes(q.id);
    document.getElementById("practice-exp-title").textContent = isCorrect
      ? `答對了！正確答案為選項 ${q.answer + 1}`
      : `答錯了，正確答案為選項 ${q.answer + 1}（已自動收錄至錯題本）`;
    document.getElementById("practice-exp-body").textContent = getExplanationText(q);
    practiceWrongBtn.textContent = inWrongBook ? "已收錄於錯題本（點擊移出）" : "猜對的？手動加入錯題本";
    mountNoteWidget(document.getElementById("practice-note-slot"), q.id);
    expBox.hidden = false;
  } else {
    document.getElementById("practice-note-slot").innerHTML = "";
    expBox.hidden = true;
  }

  document.getElementById("practice-prev-btn").disabled = practiceIndex === 0;
  document.getElementById("practice-next-btn").textContent =
    practiceIndex === total - 1 ? "回到第 1 題" : "下一題";
}

function handlePracticeAnswer(idx) {
  if (practiceList.length === 0) return;
  const q = practiceList[practiceIndex];
  if (practiceAnswers[q.id] !== undefined) return;

  const isCorrect = idx === q.answer;
  practiceAnswers[q.id] = idx;
  if (isCorrect) practiceSessionCorrect += 1;
  else practiceSessionWrong += 1;

  appState = recordPracticeAnswer(appState, q.id, isCorrect);
  renderStats();
  renderPracticeQuestion();
}

function handleTogglePracticeBookmark() {
  if (practiceList.length === 0) return;
  const q = practiceList[practiceIndex];
  appState = toggleBookmark(appState, q.id);
  renderCategoryChips();
  renderPracticeQuestion();
}

function prevPracticeQuestion() {
  if (practiceIndex > 0) {
    practiceIndex -= 1;
    renderPracticeQuestion();
  }
}

function nextPracticeQuestion() {
  if (practiceList.length === 0) return;
  practiceIndex = (practiceIndex + 1) % practiceList.length;
  renderPracticeQuestion();
}

/* ==================== Mock Exam (Step 3) ==================== */

function getFullExamQuotas() {
  if (hazardVideoQuestions.length > 0) {
    return [
      { category: "正確觀念與態度", count: 17 },
      { category: "主動停讓文化", count: 10 },
      { category: "安全駕駛能力", count: 18 },
      { category: "危險感知能力", count: 5, scenarioOnly: true },
    ];
  }
  return [
    { category: "正確觀念與態度", count: 19 },
    { category: "主動停讓文化", count: 11 },
    { category: "安全駕駛能力", count: 20 },
  ];
}

function getMiniExamQuotas() {
  if (hazardVideoQuestions.length > 0) {
    return [
      { category: "正確觀念與態度", count: 3 },
      { category: "主動停讓文化", count: 2 },
      { category: "安全駕駛能力", count: 4 },
      { category: "危險感知能力", count: 1, scenarioOnly: true },
    ];
  }
  return [
    { category: "正確觀念與態度", count: 4 },
    { category: "主動停讓文化", count: 2 },
    { category: "安全駕駛能力", count: 4 },
  ];
}

function sampleExamQuestions(totalCount, quotas) {
  const all = getAllQuestions();
  const usedIds = new Set();
  const scenarioPicked = [];
  const normalPicked = [];

  for (const rule of quotas) {
    const pool = shuffleArray(
      all.filter((q) => {
        if (usedIds.has(q.id)) return false;
        if (rule.scenarioOnly) return q.type === "scenario" || q.category === rule.category;
        return q.category === rule.category && q.type !== "scenario";
      })
    );
    const slice = pool.slice(0, rule.count);
    slice.forEach((q) => {
      usedIds.add(q.id);
      if (rule.scenarioOnly) scenarioPicked.push(q);
      else normalPicked.push(q);
    });
  }

  // 若任一架構題數不足（例如離線備用題庫），從剩餘題庫補足至目標題數
  const currentTotal = scenarioPicked.length + normalPicked.length;
  if (currentTotal < totalCount) {
    const extras = shuffleArray(all.filter((q) => !usedIds.has(q.id))).slice(
      0,
      totalCount - currentTotal
    );
    normalPicked.push(...extras);
  }

  // 危險感知影片題固定排在最前面（彼此之間順序隨機），其餘一般選擇題隨機排在後方
  return [...shuffleArray(scenarioPicked), ...shuffleArray(normalPicked)];
}

function startExam(totalCount, quotas, durationSec, modeLabel) {
  stopExamTimer();
  const questions = sampleExamQuestions(totalCount, quotas);
  lastExamReview = null;
  examSession = {
    modeLabel,
    questions,
    answers: {},
    flagged: new Set(),
    currentIndex: 0,
    totalSec: durationSec,
    remainSec: durationSec,
    timerId: null,
  };

  document.getElementById("exam-confirm-banner").hidden = true;
  examSession.timerId = window.setInterval(() => {
    if (!examSession) return;
    examSession.remainSec -= 1;
    updateExamTimerDisplay();
    if (examSession.remainSec <= 0) {
      finishExam();
    }
  }, 1000);

  renderExamView();
}

function stopExamTimer() {
  if (examSession?.timerId) {
    clearInterval(examSession.timerId);
    examSession.timerId = null;
  }
}

function updateExamTimerDisplay() {
  if (!examSession) return;
  const el = document.getElementById("exam-timer-display");
  el.textContent = formatTimeMMSS(examSession.remainSec);
  const urgentThreshold = examSession.totalSec >= 1800 ? 300 : 60;
  el.classList.toggle("is-urgent", examSession.remainSec <= urgentThreshold);
}

function renderExamView() {
  const lobbyEl = document.getElementById("exam-lobby");
  const runningEl = document.getElementById("exam-running");
  const resultEl = document.getElementById("exam-result");

  if (examSession) {
    lobbyEl.hidden = true;
    runningEl.hidden = false;
    resultEl.hidden = true;
    renderExamRunning();
  } else if (lastExamReview) {
    lobbyEl.hidden = true;
    runningEl.hidden = true;
    resultEl.hidden = false;
    renderExamResult();
  } else {
    lobbyEl.hidden = false;
    runningEl.hidden = true;
    resultEl.hidden = true;
    renderExamHistory();
  }
}

function renderExamHistory() {
  const emptyEl = document.getElementById("exam-history-empty");
  const tableEl = document.getElementById("exam-history-table");
  const bodyEl = document.getElementById("exam-history-body");

  const history = [...appState.examHistory].reverse();
  if (history.length === 0) {
    emptyEl.hidden = false;
    tableEl.hidden = true;
    return;
  }

  emptyEl.hidden = true;
  tableEl.hidden = false;
  bodyEl.innerHTML = "";

  history.slice(0, 8).forEach((item) => {
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td>${item.date}</td>
      <td class="num">${item.total} 題</td>
      <td class="num"><strong>${item.score} 分</strong></td>
      <td><span class="status-pill ${item.passed ? "status-pill--pass" : "status-pill--fail"}">${item.passed ? "及格" : "未及格"}</span></td>
    `;
    bodyEl.appendChild(tr);
  });
}

function renderExamRunning() {
  if (!examSession) return;
  const { questions, answers, flagged, currentIndex, modeLabel } = examSession;
  const total = questions.length;
  const q = questions[currentIndex];
  const answeredCount = Object.keys(answers).length;

  document.getElementById("exam-mode-label").textContent = modeLabel;
  document.getElementById("exam-answered-count").textContent = `${answeredCount} / ${total}`;
  updateExamTimerDisplay();

  document.getElementById("exam-q-category").textContent = q.category;
  document.getElementById("exam-q-scenario").hidden = q.type !== "scenario";
  document.getElementById("exam-q-counter").textContent = `第 ${currentIndex + 1} / ${total} 題`;

  const flagBtn = document.getElementById("exam-flag-btn");
  const isFlagged = flagged.has(q.id);
  flagBtn.setAttribute("aria-pressed", String(isFlagged));
  flagBtn.querySelector("span").textContent = isFlagged ? "已標記待檢查" : "標記待檢查";

  renderMediaStage(document.getElementById("exam-sign-stage"), q);

  document.getElementById("exam-q-stem").textContent = q.question;

  const optContainer = document.getElementById("exam-q-options");
  optContainer.innerHTML = "";
  const chosen = answers[q.id];

  q.options.forEach((optText, idx) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "option-btn";
    if (chosen === idx) btn.classList.add("is-selected");

    appendOptionContent(btn, q, idx, optText);
    btn.addEventListener("click", () => selectExamOption(idx));
    optContainer.appendChild(btn);
  });

  document.getElementById("exam-prev-btn").disabled = currentIndex === 0;
  document.getElementById("exam-next-btn").disabled = currentIndex === total - 1;

  // Answer card grid
  const gridEl = document.getElementById("exam-answer-grid");
  gridEl.innerHTML = "";
  questions.forEach((item, idx) => {
    const cell = document.createElement("button");
    cell.type = "button";
    cell.className = "q-cell";
    cell.textContent = String(idx + 1);
    if (answers[item.id] !== undefined) cell.classList.add("is-answered");
    if (flagged.has(item.id)) cell.classList.add("is-flagged");
    if (idx === currentIndex) cell.classList.add("is-current");
    cell.addEventListener("click", () => {
      examSession.currentIndex = idx;
      renderExamRunning();
    });
    gridEl.appendChild(cell);
  });
}

function selectExamOption(idx) {
  if (!examSession) return;
  const q = examSession.questions[examSession.currentIndex];
  examSession.answers[q.id] = idx;
  renderExamRunning();
}

function requestFinishExam() {
  if (!examSession) return;
  const unanswered = examSession.questions.length - Object.keys(examSession.answers).length;
  if (unanswered > 0) {
    document.getElementById("exam-confirm-text").textContent =
      `還有 ${unanswered} 題尚未作答（未答題以答錯計），確定要直接交卷嗎？`;
    document.getElementById("exam-confirm-banner").hidden = false;
  } else {
    finishExam();
  }
}

function finishExam() {
  if (!examSession) return;
  stopExamTimer();

  const { questions, answers, totalSec, remainSec } = examSession;
  const total = questions.length;
  let correct = 0;
  const wrongQuestionIds = [];

  questions.forEach((q) => {
    if (answers[q.id] === q.answer) {
      correct += 1;
    } else {
      wrongQuestionIds.push(q.id);
    }
  });

  const score = Math.round((correct / total) * 100);
  const passed = score >= 85;
  const durationSec = Math.max(1, totalSec - remainSec);

  appState = recordExamResult(appState, {
    total,
    correct,
    score,
    passed,
    durationSec,
    questionIds: questions.map((q) => q.id),
    wrongQuestionIds,
  });

  lastExamReview = {
    questions,
    answers,
    score,
    correct,
    total,
    passed,
    durationSec,
    filterMode: wrongQuestionIds.length > 0 ? "wrong" : "all",
  };

  examSession = null;
  renderStats();
  renderExamView();
}

function renderExamResult() {
  if (!lastExamReview) return;
  const { questions, answers, score, correct, total, passed, durationSec, filterMode } = lastExamReview;
  const wrongCount = total - correct;

  const pillEl = document.getElementById("result-pass-pill");
  pillEl.textContent = passed ? "模擬考及格" : "未達及格線（85 分）";
  pillEl.className = `status-pill ${passed ? "status-pill--pass" : "status-pill--fail"}`;

  document.getElementById("result-score-num").textContent = String(score);
  document.getElementById("result-summary-text").textContent =
    `共 ${total} 題，答對 ${correct} 題、答錯 ${wrongCount} 題，用時 ${formatTimeMMSS(durationSec)}。${wrongCount > 0 ? "所有錯題已自動收錄至錯題本。" : "太強了，全對過關！"}`;

  // 各架構得分與弱點分析
  const breakdownEl = document.getElementById("exam-category-breakdown");
  breakdownEl.innerHTML = "";
  const catOrder = ["正確觀念與態度", "主動停讓文化", "安全駕駛能力", "危險感知能力"];
  const catStats = new Map();
  questions.forEach((q) => {
    const key = q.type === "scenario" ? "危險感知能力" : q.category;
    if (!catStats.has(key)) catStats.set(key, { total: 0, correct: 0 });
    const entry = catStats.get(key);
    entry.total += 1;
    if (answers[q.id] === q.answer) entry.correct += 1;
  });

  const sortedCats = [
    ...catOrder.filter((c) => catStats.has(c)),
    ...Array.from(catStats.keys()).filter((c) => !catOrder.includes(c)),
  ];

  sortedCats.forEach((cat) => {
    const st = catStats.get(cat);
    const pct = Math.round((st.correct / st.total) * 100);
    const isWeak = pct < 85;

    const card = document.createElement("div");
    card.className = `cat-stat-card ${isWeak ? "is-weak" : ""}`;
    card.innerHTML = `
      <div class="cat-stat-card__top">
        <span class="cat-stat-card__name">${cat}</span>
        <span class="cat-stat-card__pct">${pct}%</span>
      </div>
      <div class="progress-track" aria-hidden="true">
        <div class="progress-fill" style="transform: scaleX(${st.correct / st.total})"></div>
      </div>
      <div class="cat-stat-card__foot">
        <span class="num">答對 ${st.correct} / ${st.total} 題${isWeak ? "（建議加強）" : "（已達標）"}</span>
        <button class="btn btn--ghost" type="button" data-drill-cat="${cat}">刷此分類</button>
      </div>
    `;
    card.querySelector("[data-drill-cat]").addEventListener("click", () => {
      practiceCategory = cat;
      practiceUnpracticedOnly = false;
      document.getElementById("practice-unpracticed-toggle").checked = false;
      rebuildPracticeList(true);
      switchTab("practice");
    });
    breakdownEl.appendChild(card);
  });

  document.getElementById("review-filter-wrong").setAttribute("aria-pressed", String(filterMode === "wrong"));
  document.getElementById("review-filter-all").setAttribute("aria-pressed", String(filterMode === "all"));

  const listEl = document.getElementById("exam-review-list");
  listEl.innerHTML = "";

  const items = questions
    .map((q, idx) => ({ q, num: idx + 1, chosen: answers[q.id] }))
    .filter((entry) => (filterMode === "wrong" ? entry.chosen !== entry.q.answer : true));

  if (items.length === 0) {
    listEl.innerHTML = `<p class="hint-text">本次測驗沒有錯題，表現非常穩定！</p>`;
    return;
  }

  items.forEach(({ q, num, chosen }) => {
    const isCorrect = chosen === q.answer;
    const inWrongBook = appState.wrongIds.includes(q.id);
    const div = document.createElement("div");
    div.className = `review-item ${isCorrect ? "" : "is-wrong"}`;
    const chosenText = chosen !== undefined ? `選項 ${chosen + 1}：${q.options[chosen]}` : "未作答";
    const correctText = `選項 ${q.answer + 1}：${q.options[q.answer]}`;

    const mediaHtml = q.video
      ? buildVideoMarkup(q.video)
      : q.image
        ? `<div class="sign-stage"><img class="question-img" src="${q.image}" alt="題目圖示" loading="lazy"></div>`
        : q.optionImages
          ? `<div class="sign-stage">${q.optionImages
              .map((src, i) => `<span>(${i + 1})<img class="option-img" src="${src}" alt="選項 ${i + 1}" loading="lazy"></span>`)
              .join("")}</div>`
          : q.signKey
            ? `<div class="sign-stage">${renderSignMarkup(q.signKey)}</div>`
            : "";

    const wrongBtnLabel = inWrongBook
      ? "已收錄於錯題本（點擊移出）"
      : "猜對的？手動加入錯題本";

    div.innerHTML = `
      <div class="review-item__head">
        <span class="tag">${q.category} · 第 ${num} 題</span>
        <div class="nav-btn-group">
          <button class="btn btn--ghost" type="button" data-review-wrong-toggle="${q.id}">${wrongBtnLabel}</button>
          <span class="status-pill ${isCorrect ? "status-pill--pass" : "status-pill--fail"}">${isCorrect ? "答對" : "答錯"}</span>
        </div>
      </div>
      ${mediaHtml}
      <div class="review-item__stem">${q.question}</div>
      <div class="review-item__meta">你的作答：${chosenText}</div>
      <div class="review-item__meta"><strong>正確答案：${correctText}</strong></div>
      <div class="review-item__exp">說明：${getExplanationText(q)}</div>
      <div class="note-slot" data-note-slot></div>
    `;
    div.querySelector("[data-review-wrong-toggle]").addEventListener("click", () => {
      appState = toggleWrongId(appState, q.id);
      renderStats();
      renderExamResult();
    });
    mountNoteWidget(div.querySelector("[data-note-slot]"), q.id);
    listEl.appendChild(div);
  });
}

/* ==================== Wrong Book (Step 3) ==================== */

function renderWrongBook() {
  const qMap = getQuestionMap();
  const validWrongIds = appState.wrongIds.filter((id) => qMap.has(id));
  const summaryEl = document.getElementById("bank-count-summary");
  if (summaryEl) {
    summaryEl.textContent = `目前內建題庫：${officialQuestions.length} 題官方文字標誌 ＋ ${hazardVideoQuestions.length} 題危險感知影片（共 ${getAllQuestions().length} 題）。`;
  }

  document.getElementById("wrong-book-summary").textContent =
    `目前共有 ${validWrongIds.length} 題待複習錯題。`;
  document.getElementById("start-wrong-drill-btn").disabled = validWrongIds.length === 0;
  document.getElementById("clear-wrong-btn").disabled = validWrongIds.length === 0;

  const drillCard = document.getElementById("wrong-drill-card");
  const listSheet = document.getElementById("wrong-list-sheet");

  if (wrongDrill && wrongDrill.ids.length > 0) {
    drillCard.hidden = false;
    listSheet.hidden = true;
    renderWrongDrillCard();
    return;
  }

  wrongDrill = null;
  drillCard.hidden = true;
  listSheet.hidden = false;

  const emptyEl = document.getElementById("wrong-empty-state");
  const listEl = document.getElementById("wrong-list-container");

  if (validWrongIds.length === 0) {
    emptyEl.hidden = false;
    listEl.hidden = true;
    return;
  }

  emptyEl.hidden = true;
  listEl.hidden = false;
  listEl.innerHTML = "";

  validWrongIds.forEach((id) => {
    const q = qMap.get(id);
    const item = document.createElement("div");
    item.className = "review-item";
    const mediaHtml = q.video
      ? buildVideoMarkup(q.video)
      : q.image
        ? `<div class="sign-stage"><img class="question-img" src="${q.image}" alt="題目圖示" loading="lazy"></div>`
        : q.optionImages
          ? `<div class="sign-stage">${q.optionImages
              .map((src, i) => `<span>(${i + 1})<img class="option-img" src="${src}" alt="選項 ${i + 1}" loading="lazy"></span>`)
              .join("")}</div>`
          : q.signKey
            ? `<div class="sign-stage">${renderSignMarkup(q.signKey)}</div>`
            : "";

    item.innerHTML = `
      <div class="review-item__head">
        <span class="tag tag--accent">${q.category}${q.number ? ` · 官方第 ${q.number} 題` : ""}</span>
        <button class="btn btn--ghost" type="button" data-remove-wrong="${q.id}">已學會，移出錯題本</button>
      </div>
      ${mediaHtml}
      <div class="review-item__stem">${q.question}</div>
      <div class="review-item__meta"><strong>正確答案：選項 ${q.answer + 1}（${q.options[q.answer]}）</strong></div>
      <div class="review-item__exp">說明：${getExplanationText(q)}</div>
      <div class="note-slot" data-note-slot></div>
    `;
    item.querySelector("[data-remove-wrong]").addEventListener("click", () => {
      appState = removeWrongId(appState, q.id);
      renderStats();
      renderWrongBook();
    });
    mountNoteWidget(item.querySelector("[data-note-slot]"), q.id);
    listEl.appendChild(item);
  });
}

function startWrongDrill() {
  const qMap = getQuestionMap();
  const ids = shuffleArray(appState.wrongIds.filter((id) => qMap.has(id)));
  if (ids.length === 0) return;
  wrongDrill = { ids, index: 0, selected: null };
  renderWrongBook();
}

function renderWrongDrillCard() {
  if (!wrongDrill || wrongDrill.ids.length === 0) {
    wrongDrill = null;
    renderWrongBook();
    return;
  }

  const qMap = getQuestionMap();
  const q = qMap.get(wrongDrill.ids[wrongDrill.index]);
  if (!q) {
    wrongDrill = null;
    renderWrongBook();
    return;
  }

  document.getElementById("wrong-drill-category").textContent = q.category;
  document.getElementById("wrong-drill-counter").textContent =
    `錯題 ${wrongDrill.index + 1} / ${wrongDrill.ids.length}`;

  renderMediaStage(document.getElementById("wrong-drill-sign"), q);

  document.getElementById("wrong-drill-stem").textContent = q.question;

  const optContainer = document.getElementById("wrong-drill-options");
  optContainer.innerHTML = "";

  q.options.forEach((optText, idx) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "option-btn";
    btn.disabled = wrongDrill.selected !== null;

    if (wrongDrill.selected !== null) {
      if (idx === q.answer) btn.classList.add("is-correct");
      else if (idx === wrongDrill.selected && idx !== q.answer) btn.classList.add("is-wrong");
    }

    appendOptionContent(btn, q, idx, optText);
    btn.addEventListener("click", () => handleWrongDrillAnswer(idx));
    optContainer.appendChild(btn);
  });

  const expBox = document.getElementById("wrong-drill-explanation");
  const removeBtn = document.getElementById("wrong-drill-remove-btn");
  const noteSlot = document.getElementById("wrong-drill-note-slot");
  const showNoteToggle = document.getElementById("wrong-drill-show-note-toggle");
  if (showNoteToggle) showNoteToggle.checked = wrongDrillShowNote;

  if (wrongDrill.selected !== null) {
    const isCorrect = wrongDrill.selected === q.answer;
    document.getElementById("wrong-drill-exp-title").textContent = isCorrect
      ? `答對了！你已經掌握這道題目。`
      : `還是答錯了，正確答案為選項 ${q.answer + 1}，建議再多看一次說明。`;
    document.getElementById("wrong-drill-exp-body").textContent = getExplanationText(q);
    expBox.hidden = false;
    removeBtn.hidden = !isCorrect;
  } else {
    expBox.hidden = true;
    removeBtn.hidden = true;
  }

  if (wrongDrillShowNote || wrongDrill.selected !== null) {
    noteSlot.hidden = false;
    mountNoteWidget(noteSlot, q.id);
  } else {
    noteSlot.innerHTML = "";
    noteSlot.hidden = true;
  }
}

function handleWrongDrillAnswer(idx) {
  if (!wrongDrill || wrongDrill.selected !== null) return;
  const q = getQuestionMap().get(wrongDrill.ids[wrongDrill.index]);
  wrongDrill.selected = idx;
  appState = recordPracticeAnswer(appState, q.id, idx === q.answer);
  renderStats();
  renderWrongDrillCard();
}

function triggerDownload(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function showBanner(elId, message, isError = false) {
  const el = document.getElementById(elId);
  el.textContent = message;
  el.className = `feedback-banner ${isError ? "is-error" : "is-success"}`;
  el.hidden = false;
}

function renderSyncStatus(statusLabel = null) {
  const tagEl = document.getElementById("sync-status-tag");
  const tokenInput = document.getElementById("sync-token-input");
  const connectBtn = document.getElementById("sync-connect-btn");
  const syncNowBtn = document.getElementById("sync-now-btn");
  const disconnectBtn = document.getElementById("sync-disconnect-btn");

  const connected = Boolean(syncCfg.token);
  if (statusLabel) {
    tagEl.textContent = statusLabel;
  } else if (connected) {
    const timeStr = syncCfg.lastSyncedAt
      ? new Date(syncCfg.lastSyncedAt).toLocaleTimeString("zh-TW", { hour: "2-digit", minute: "2-digit" })
      : "";
    tagEl.textContent = timeStr ? `已同步 ${timeStr}` : "已連線";
  } else {
    tagEl.textContent = "未啟用";
  }

  if (connected && !tokenInput.value) {
    tokenInput.value = syncCfg.token;
  }
  connectBtn.hidden = connected;
  syncNowBtn.hidden = !connected;
  disconnectBtn.hidden = !connected;
}

async function backgroundPullSync() {
  if (!syncCfg.token) return;
  try {
    renderSyncStatus("同步中…");
    const pulled = await pullFromGist(syncCfg);
    if (pulled && pulled.state) {
      const remoteUpdated = Number(pulled.state.updatedAt) || 0;
      const localUpdated = Number(appState.updatedAt) || 0;
      if (remoteUpdated > localUpdated) {
        isApplyingRemote = true;
        appState = applySyncedState(pulled.state);
        if (warmupSelected === null) {
          warmupIndex = Number(appState.warmupIndex) || 0;
        }
        isApplyingRemote = false;
        rebuildPracticeList(false);
        renderStats();
        renderWarmupQuestion();
        if (getTabFromHash() === "bank") renderWrongBook();
        if (getTabFromHash() === "exam" && !examSession) renderExamView();
      }
      syncCfg = { ...syncCfg, gistId: pulled.gistId, lastSyncedAt: Date.now() };
    }
    renderSyncStatus();
  } catch {
    renderSyncStatus("同步待重試");
  }
}

function scheduleBackgroundPush(latestState) {
  if (!syncCfg.token || isApplyingRemote) return;
  if (syncDebounceTimer) clearTimeout(syncDebounceTimer);
  renderSyncStatus("待同步…");
  syncDebounceTimer = window.setTimeout(async () => {
    try {
      renderSyncStatus("同步中…");
      syncCfg = await pushToGist(syncCfg, latestState);
      renderSyncStatus();
    } catch {
      renderSyncStatus("同步失敗");
    }
  }, 1500);
}

/* ==================== Initialization ==================== */

async function loadOfficialQuestionBank() {
  try {
    const res = await fetch("./data/official-questions.json?v=20260627", { cache: "no-cache" });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data) && data.length > 0) {
        officialQuestions = data;
      }
    }
  } catch {
    // 離線或找不到官方 JSON 時，維持內建備用題庫
  }

  try {
    const vRes = await fetch("./data/hazard-videos.json?v=20260625-10", { cache: "no-cache" });
    if (vRes.ok) {
      const vData = await vRes.json();
      if (Array.isArray(vData) && vData.length > 0) {
        hazardVideoQuestions = vData;
      }
    }
  } catch {
    // 尚未匯入官方危險感知影片題庫時，自動使用內建 10 題文字情境題
  }
}

async function init() {
  await loadOfficialQuestionBank();
  document.querySelectorAll(".nav-tab").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  window.addEventListener("hashchange", () => switchTab(getTabFromHash()));

  // Dashboard controls
  document.getElementById("exam-date-input").addEventListener("change", (e) => {
    appState = { ...appState, examDate: e.target.value };
    saveState(appState);
    renderStats();
  });

  document.getElementById("daily-goal-select").addEventListener("change", (e) => {
    appState = { ...appState, dailyGoal: Number(e.target.value) };
    saveState(appState);
    renderStats();
  });

  document.getElementById("warmup-prev-btn").addEventListener("click", prevWarmupQuestion);
  document.getElementById("warmup-next-btn").addEventListener("click", nextWarmupQuestion);
  document.getElementById("warmup-wrong-toggle-btn").addEventListener("click", () => {
    const all = getAllQuestions();
    const q = all[warmupIndex % all.length];
    if (!q) return;
    appState = toggleWrongId(appState, q.id);
    renderStats();
    renderWarmupQuestion();
  });
  document.getElementById("goto-practice-btn").addEventListener("click", () => switchTab("practice"));

  // Practice controls
  document.getElementById("practice-shuffle-toggle").addEventListener("change", (e) => {
    practiceShuffle = e.target.checked;
    rebuildPracticeList(true);
  });

  document.getElementById("practice-unpracticed-toggle").addEventListener("change", (e) => {
    practiceUnpracticedOnly = e.target.checked;
    rebuildPracticeList(true);
  });

  document.getElementById("practice-bookmark-btn").addEventListener("click", handleTogglePracticeBookmark);
  document.getElementById("practice-wrong-toggle-btn").addEventListener("click", () => {
    if (practiceList.length === 0) return;
    const q = practiceList[practiceIndex];
    appState = toggleWrongId(appState, q.id);
    renderStats();
    renderPracticeQuestion();
  });
  document.getElementById("practice-prev-btn").addEventListener("click", prevPracticeQuestion);
  document.getElementById("practice-next-btn").addEventListener("click", nextPracticeQuestion);
  document.getElementById("practice-reset-filter-btn").addEventListener("click", () => {
    practiceCategory = "全部";
    practiceUnpracticedOnly = false;
    document.getElementById("practice-unpracticed-toggle").checked = false;
    rebuildPracticeList(true);
  });

  // Mock Exam controls
  document.getElementById("start-full-exam-btn").addEventListener("click", () => {
    startExam(50, getFullExamQuotas(), 30 * 60, "50 題正式模擬考");
  });

  document.getElementById("start-mini-exam-btn").addEventListener("click", () => {
    startExam(10, getMiniExamQuotas(), 6 * 60, "10 題快速小考");
  });

  document.getElementById("exam-flag-btn").addEventListener("click", () => {
    if (!examSession) return;
    const q = examSession.questions[examSession.currentIndex];
    if (examSession.flagged.has(q.id)) examSession.flagged.delete(q.id);
    else examSession.flagged.add(q.id);
    renderExamRunning();
  });

  document.getElementById("exam-prev-btn").addEventListener("click", () => {
    if (examSession && examSession.currentIndex > 0) {
      examSession.currentIndex -= 1;
      renderExamRunning();
    }
  });

  document.getElementById("exam-next-btn").addEventListener("click", () => {
    if (examSession && examSession.currentIndex < examSession.questions.length - 1) {
      examSession.currentIndex += 1;
      renderExamRunning();
    }
  });

  document.getElementById("exam-submit-btn").addEventListener("click", requestFinishExam);
  document.getElementById("exam-confirm-cancel").addEventListener("click", () => {
    document.getElementById("exam-confirm-banner").hidden = true;
  });
  document.getElementById("exam-confirm-yes").addEventListener("click", finishExam);

  document.getElementById("exam-quit-btn").addEventListener("click", () => {
    stopExamTimer();
    examSession = null;
    renderExamView();
  });

  document.getElementById("result-retry-btn").addEventListener("click", () => {
    lastExamReview = null;
    renderExamView();
  });

  document.getElementById("result-goto-wrong-btn").addEventListener("click", () => {
    switchTab("bank");
  });

  document.getElementById("review-filter-wrong").addEventListener("click", () => {
    if (!lastExamReview) return;
    lastExamReview.filterMode = "wrong";
    renderExamResult();
  });

  document.getElementById("review-filter-all").addEventListener("click", () => {
    if (!lastExamReview) return;
    lastExamReview.filterMode = "all";
    renderExamResult();
  });

  // Wrong Book controls
  document.getElementById("start-wrong-drill-btn").addEventListener("click", startWrongDrill);
  document.getElementById("wrong-drill-show-note-toggle").addEventListener("change", (e) => {
    wrongDrillShowNote = e.target.checked;
    renderWrongDrillCard();
  });
  document.getElementById("exit-wrong-drill-btn").addEventListener("click", () => {
    wrongDrill = null;
    renderWrongBook();
  });

  document.getElementById("wrong-drill-remove-btn").addEventListener("click", () => {
    if (!wrongDrill) return;
    const removedId = wrongDrill.ids[wrongDrill.index];
    appState = removeWrongId(appState, removedId);
    wrongDrill.ids = wrongDrill.ids.filter((id) => id !== removedId);
    if (wrongDrill.index >= wrongDrill.ids.length) {
      wrongDrill.index = 0;
    }
    wrongDrill.selected = null;
    renderStats();
    renderWrongBook();
  });

  document.getElementById("wrong-drill-next-btn").addEventListener("click", () => {
    if (!wrongDrill || wrongDrill.ids.length === 0) return;
    wrongDrill.index = (wrongDrill.index + 1) % wrongDrill.ids.length;
    wrongDrill.selected = null;
    renderWrongDrillCard();
  });

  document.getElementById("clear-wrong-btn").addEventListener("click", () => {
    document.getElementById("clear-wrong-confirm").hidden = false;
  });

  document.getElementById("clear-wrong-cancel").addEventListener("click", () => {
    document.getElementById("clear-wrong-confirm").hidden = true;
  });

  document.getElementById("clear-wrong-yes").addEventListener("click", () => {
    document.getElementById("clear-wrong-confirm").hidden = true;
    wrongDrill = null;
    appState = clearWrongIds(appState);
    renderStats();
    renderWrongBook();
  });

  document.getElementById("wrong-goto-exam-btn").addEventListener("click", () => switchTab("exam"));

  // Backup controls
  document.getElementById("export-backup-btn").addEventListener("click", () => {
    const stamp = new Date().toISOString().slice(0, 10);
    triggerDownload(`路考筆記備份_${stamp}.json`, exportBackupJson(appState), "application/json;charset=utf-8");
    showBanner("backup-feedback", "學習進度備份檔已下載。", false);
  });

  const restoreInput = document.getElementById("restore-backup-input");
  restoreInput.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      appState = importBackupJson(text);
      rebuildPracticeList(true);
      renderStats();
      renderWarmupQuestion();
      renderWrongBook();
      showBanner("backup-feedback", "學習進度已成功還原！", false);
    } catch (err) {
      showBanner("backup-feedback", `還原失敗：${err.message}`, true);
    } finally {
      restoreInput.value = "";
    }
  });

  // Cloud Sync controls (GitHub Secret Gist)
  document.getElementById("sync-connect-btn").addEventListener("click", async () => {
    const token = document.getElementById("sync-token-input").value.trim();
    if (!token) {
      showBanner("sync-feedback", "請先貼上你的 GitHub Token。", true);
      return;
    }
    try {
      renderSyncStatus("連線中…");
      const res = await connectAndSync(token, appState);
      syncCfg = res.cfg;
      if (res.direction === "pulled") {
        isApplyingRemote = true;
        appState = applySyncedState(res.state);
        warmupIndex = Number(appState.warmupIndex) || 0;
        warmupSelected = null;
        isApplyingRemote = false;
        rebuildPracticeList(false);
        renderStats();
        renderWarmupQuestion();
        renderWrongBook();
        showBanner("sync-feedback", "已連線並從雲端同步最新學習進度！之後答題會自動同步。", false);
      } else {
        showBanner("sync-feedback", "已建立雲端私密同步筆記並上傳目前進度！在另一台裝置貼上同一組 Token 即可自動同步。", false);
      }
      renderSyncStatus();
    } catch (err) {
      renderSyncStatus("未啟用");
      showBanner("sync-feedback", err.message, true);
    }
  });

  document.getElementById("sync-now-btn").addEventListener("click", async () => {
    if (!syncCfg.token) return;
    try {
      renderSyncStatus("同步中…");
      const res = await connectAndSync(syncCfg.token, appState);
      syncCfg = res.cfg;
      if (res.direction === "pulled") {
        isApplyingRemote = true;
        appState = applySyncedState(res.state);
        warmupIndex = Number(appState.warmupIndex) || 0;
        warmupSelected = null;
        isApplyingRemote = false;
        rebuildPracticeList(false);
        renderStats();
        renderWarmupQuestion();
        renderWrongBook();
        showBanner("sync-feedback", "已從雲端拉取最新進度。", false);
      } else {
        showBanner("sync-feedback", "已將目前進度同步至雲端。", false);
      }
      renderSyncStatus();
    } catch (err) {
      renderSyncStatus("同步失敗");
      showBanner("sync-feedback", err.message, true);
    }
  });

  document.getElementById("sync-disconnect-btn").addEventListener("click", () => {
    clearSyncConfig();
    syncCfg = loadSyncConfig();
    document.getElementById("sync-token-input").value = "";
    renderSyncStatus();
    showBanner("sync-feedback", "已中斷本機雲端同步（本機與雲端的進度都仍保留）。", false);
  });

  window.addEventListener("exam-state-changed", (e) => {
    scheduleBackgroundPush(e.detail);
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      backgroundPullSync();
    }
  });

  // Global keyboard shortcuts
  window.addEventListener("keydown", (e) => {
    if (["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement?.tagName)) return;
    const activeTab = getTabFromHash();

    if (activeTab === "dashboard") {
      if (e.key === "1" || e.key === "2" || e.key === "3") {
        handleWarmupAnswer(Number(e.key) - 1);
      } else if (e.key === "ArrowLeft") {
        prevWarmupQuestion();
      } else if (e.key === "ArrowRight" || (e.key === "Enter" && warmupSelected !== null)) {
        nextWarmupQuestion();
      }
    } else if (activeTab === "practice") {
      if (e.key === "1" || e.key === "2" || e.key === "3") {
        handlePracticeAnswer(Number(e.key) - 1);
      } else if (e.key === "ArrowLeft") {
        prevPracticeQuestion();
      } else if (e.key === "ArrowRight" || e.key === "Enter") {
        nextPracticeQuestion();
      } else if (e.key === "b" || e.key === "B") {
        handleTogglePracticeBookmark();
      }
    } else if (activeTab === "exam" && examSession) {
      if (e.key === "1" || e.key === "2" || e.key === "3") {
        selectExamOption(Number(e.key) - 1);
      } else if (e.key === "ArrowLeft" && examSession.currentIndex > 0) {
        examSession.currentIndex -= 1;
        renderExamRunning();
      } else if (e.key === "ArrowRight" && examSession.currentIndex < examSession.questions.length - 1) {
        examSession.currentIndex += 1;
        renderExamRunning();
      }
    }
  });

  rebuildPracticeList(true);
  switchTab(getTabFromHash());
  renderStats();
  renderWarmupQuestion();
  renderSyncStatus();
  backgroundPullSync();
}

init();
