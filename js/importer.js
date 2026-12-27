// 官方題庫檔案匯入與解析（支援 JSON / CSV / 貼上文字）
import { CATEGORIES } from "./questions.js";

function normalizeAnswer(raw) {
  if (raw === null || raw === undefined) return -1;
  const s = String(raw).trim().toUpperCase();
  if (s === "1" || s === "A" || s === "①") return 0;
  if (s === "2" || s === "B" || s === "②") return 1;
  if (s === "3" || s === "C" || s === "③") return 2;
  if (s === "0") return 0;
  return -1;
}

function normalizeCategory(raw) {
  const s = String(raw || "").trim();
  if (!s) return "官方匯入題庫";
  const matched = CATEGORIES.find((cat) => s.includes(cat) || cat.includes(s));
  return matched || s;
}

function parseCsvRows(text) {
  const cleaned = text.replace(/^\uFEFF/, "");
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    const next = cleaned[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field.trim());
      field = "";
    } else if (ch === "\r" && next === "\n") {
      row.push(field.trim());
      if (row.some((cell) => cell !== "")) rows.push(row);
      row = [];
      field = "";
      i += 1;
    } else if (ch === "\n" || ch === "\r") {
      row.push(field.trim());
      if (row.some((cell) => cell !== "")) rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((cell) => cell !== "")) rows.push(row);
  }
  return rows;
}

function parseJsonBank(text) {
  const parsed = JSON.parse(text);
  const arr = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed.questions)
      ? parsed.questions
      : null;

  if (!arr) {
    throw new Error("JSON 內容須為題目陣列，或包含 questions 陣列欄位。");
  }

  const valid = [];
  let invalidCount = 0;

  arr.forEach((item, idx) => {
    if (!item || typeof item !== "object") {
      invalidCount += 1;
      return;
    }

    const question = String(item.question || item.題目 || item.stem || "").trim();
    let options = Array.isArray(item.options)
      ? item.options.map((o) => String(o).trim()).filter(Boolean)
      : [item.option1 || item.選項1, item.option2 || item.選項2, item.option3 || item.選項3]
          .map((o) => String(o || "").trim())
          .filter(Boolean);

    // 允許 0-based (0,1,2) 或 1-based (1,2,3) / A,B,C
    let ansRaw = item.answer ?? item.答案 ?? item.ans;
    let answer = -1;
    if (typeof ansRaw === "number" && (ansRaw === 0 || ansRaw === 1 || ansRaw === 2)) {
      answer = ansRaw;
    } else if (typeof ansRaw === "number" && ansRaw === 3) {
      answer = 2;
    } else {
      answer = normalizeAnswer(ansRaw);
    }

    if (!question || options.length < 2 || answer < 0 || answer >= options.length) {
      invalidCount += 1;
      return;
    }

    const category = normalizeCategory(item.category || item.分類);
    const type =
      item.type === "scenario" || category.includes("危險感知") || question.includes("危險感知")
        ? "scenario"
        : "text";

    const video = String(item.video || item.影片 || "").trim();
    const record = {
      id: item.id ? String(item.id) : `custom-${Date.now()}-${idx}`,
      category,
      type: video ? "scenario" : type,
      question,
      options: options.slice(0, 3),
      answer,
      explanation:
        String(item.explanation || item.詳解 || "").trim() ||
        "此題由官方或自訂題庫匯入，建議搭配交通法規與防禦駕駛原則複習。",
    };
    if (video) record.video = video;
    valid.push(record);
  });

  return { valid, invalidCount };
}

function parseCsvBank(text) {
  const rows = parseCsvRows(text);
  if (rows.length < 2) {
    throw new Error("CSV 至少需要 1 列標題與 1 列題目資料。");
  }

  const header = rows[0].map((h) => h.toLowerCase());
  const findCol = (names) => header.findIndex((h) => names.some((n) => h.includes(n)));

  const qIdx = findCol(["題目", "question", "stem"]);
  const o1Idx = findCol(["選項1", "選項a", "option1", "opt1"]);
  const o2Idx = findCol(["選項2", "選項b", "option2", "opt2"]);
  const o3Idx = findCol(["選項3", "選項c", "option3", "opt3"]);
  const ansIdx = findCol(["答案", "正解", "answer", "ans"]);
  const catIdx = findCol(["分類", "主題", "category"]);
  const expIdx = findCol(["詳解", "解析", "explanation"]);

  if (qIdx === -1 || o1Idx === -1 || o2Idx === -1 || o3Idx === -1 || ansIdx === -1) {
    throw new Error("CSV 標題列須包含：題目、選項1、選項2、選項3、答案（可先下載範本對照）。");
  }

  const valid = [];
  let invalidCount = 0;

  for (let r = 1; r < rows.length; r++) {
    const cols = rows[r];
    const question = (cols[qIdx] || "").trim();
    const options = [(cols[o1Idx] || "").trim(), (cols[o2Idx] || "").trim(), (cols[o3Idx] || "").trim()];
    const answer = normalizeAnswer(cols[ansIdx]);

    if (!question || options.some((o) => !o) || answer < 0 || answer > 2) {
      invalidCount += 1;
      continue;
    }

    const category = normalizeCategory(catIdx >= 0 ? cols[catIdx] : "");
    const explanation =
      (expIdx >= 0 ? (cols[expIdx] || "").trim() : "") ||
      "此題由官方或自訂題庫匯入，建議搭配交通法規與防禦駕駛原則複習。";

    valid.push({
      id: `custom-${Date.now()}-${r}`,
      category,
      type: category.includes("危險感知") || question.includes("危險感知") ? "scenario" : "text",
      question,
      options,
      answer,
      explanation,
    });
  }

  return { valid, invalidCount };
}

export function parseQuestionImport(rawText, fileName = "") {
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new Error("檔案或貼上的內容為空。");
  }

  const lowerName = fileName.toLowerCase();
  if (lowerName.endsWith(".json") || trimmed.startsWith("[") || trimmed.startsWith("{")) {
    return parseJsonBank(trimmed);
  }
  return parseCsvBank(trimmed);
}

export function createSampleCsvContent() {
  const header = "分類,題目,選項1,選項2,選項3,答案,詳解";
  const rows = [
    [
      "主動停讓文化",
      "駕駛汽車行經無號誌行人穿越道，遇有行人正在穿越時應如何處置？",
      "鳴按喇叭提醒行人快步通過",
      "暫停並禮讓行人優先通過",
      "加速繞過行人前方通過",
      "2",
      "行經行人穿越道遇行人穿越，無論有無號誌皆應暫停禮讓。",
    ],
    [
      "危險感知能力",
      "【危險感知情境】行駛於狹窄巷道遇路旁停滿車輛時，應採取何種防禦駕駛作為？",
      "維持車速靠中線行駛",
      "提前減速並注意車縫間是否突然竄出行人或孩童",
      "長按喇叭警示後加速通過",
      "2",
      "巷道盲區多，應減速備煞並隨時留意突發人車。",
    ],
  ];
  const csvBody = [header, ...rows.map((r) => r.map((v) => `"${v.replaceAll('"', '""')}"`).join(","))].join("\r\n");
  return "\uFEFF" + csvBody;
}

export function createSampleJsonContent() {
  const sample = [
    {
      category: "安全駕駛能力",
      type: "text",
      question: "行駛高速公路欲變換車道時，應如何操作最安全？",
      options: [
        "直接切入相鄰車道後再打方向燈。",
        "提前開啟方向燈，確認後視鏡與擺頭檢查盲區無來車後平順變換車道。",
        "加速貼近前車後突然切換車道。"
      ],
      answer: 1,
      explanation: "變換車道應提前顯示方向燈並確認盲區安全，切忌急切或未打燈。"
    }
  ];
  return JSON.stringify(sample, null, 2);
}
