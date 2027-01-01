// 進階、防 XSS 的 Markdown 渲染器
// 支援：H1~H4 多級標題、多層縮排巢狀清單、核取方塊、表格、螢光筆 ==文字==、粗斜體、刪除線、引言、程式碼與連結
function escapeHtml(str) {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function renderInline(text) {
  let out = escapeHtml(text);

  // 行內程式碼 `code`（先用佔位符保護避免內部符號被二次解析）
  const codeTokens = [];
  out = out.replace(/`([^`]+)`/g, (_, inner) => {
    const idx = codeTokens.length;
    codeTokens.push(`<code>${inner}</code>`);
    return `\u0000CODE${idx}\u0000`;
  });

  // 安全連結 [文字](https://...)
  out = out.replace(
    /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
    '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>'
  );
  // 螢光筆標記 ==text==
  out = out.replace(/==([^=\n]+)==/g, "<mark>$1</mark>");
  // 粗體 **text** 或 __text__
  out = out.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/__([^_\n]+)__/g, "<strong>$1</strong>");
  // 刪除線 ~~text~~
  out = out.replace(/~~([^~\n]+)~~/g, "<del>$1</del>");
  // 斜體 *text*
  out = out.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>");

  // 還原行內程式碼
  out = out.replace(/\u0000CODE(\d+)\u0000/g, (_, i) => codeTokens[Number(i)]);
  return out;
}

function getIndentLevel(line) {
  const expanded = line.replace(/\t/g, "  ");
  const match = expanded.match(/^( *)/);
  const spaces = match ? match[1].length : 0;
  return Math.floor(spaces / 2);
}

function isTableSeparator(line) {
  return /^\s*\|?(\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$/.test(line);
}

function splitTableRow(line) {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split("|").map((cell) => cell.trim());
}

export function renderMarkdown(raw) {
  const src = String(raw || "").replace(/\r\n?/g, "\n").trim();
  if (!src) return "";

  const lines = src.split("\n");
  const html = [];

  // 多層清單堆疊：每層紀錄 { tag: "ul" | "ol", level: number }
  const listStack = [];
  let inCode = false;
  let codeLines = [];
  let paraLines = [];
  let quoteLines = [];

  const flushParagraph = () => {
    if (paraLines.length === 0) return;
    const rendered = paraLines.map((ln) => {
      const indent = getIndentLevel(ln);
      const body = renderInline(ln.trim());
      return indent > 0 ? `<span class="md-indent" style="--indent:${indent}">${body}</span>` : body;
    });
    html.push(`<p>${rendered.join("<br>")}</p>`);
    paraLines = [];
  };

  const flushQuote = () => {
    if (quoteLines.length === 0) return;
    html.push(`<blockquote>${quoteLines.map(renderInline).join("<br>")}</blockquote>`);
    quoteLines = [];
  };

  const closeListsToLevel = (targetLevel = -1) => {
    while (listStack.length > 0 && listStack[listStack.length - 1].level > targetLevel) {
      const top = listStack.pop();
      html.push(`</${top.tag}>`);
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // 圍欄程式碼區塊 ```
    if (line.trim().startsWith("```")) {
      flushParagraph();
      flushQuote();
      closeListsToLevel(-1);
      if (!inCode) {
        inCode = true;
        codeLines = [];
      } else {
        html.push(`<pre><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
        inCode = false;
        codeLines = [];
      }
      continue;
    }

    if (inCode) {
      codeLines.push(line);
      continue;
    }

    const trimmed = line.trim();
    if (!trimmed) {
      flushParagraph();
      flushQuote();
      closeListsToLevel(-1);
      continue;
    }

    // Markdown 表格偵測（當前行含 | 且下一行是 --- 分隔列）
    if (trimmed.includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      flushParagraph();
      flushQuote();
      closeListsToLevel(-1);

      const headers = splitTableRow(line);
      i += 1; // 跳過分隔列
      const bodyRows = [];
      while (i + 1 < lines.length && lines[i + 1].trim().includes("|") && lines[i + 1].trim() !== "") {
        i += 1;
        bodyRows.push(splitTableRow(lines[i]));
      }

      const thHtml = headers.map((h) => `<th>${renderInline(h)}</th>`).join("");
      const trHtml = bodyRows
        .map((row) => {
          const cells = headers
            .map((_, colIdx) => `<td>${renderInline(row[colIdx] || "")}</td>`)
            .join("");
          return `<tr>${cells}</tr>`;
        })
        .join("");

      html.push(
        `<div class="md-table-wrap"><table><thead><tr>${thHtml}</tr></thead><tbody>${trHtml}</tbody></table></div>`
      );
      continue;
    }

    // 分隔線 ---
    if (/^(-{3,}|\*{3,})$/.test(trimmed)) {
      flushParagraph();
      flushQuote();
      closeListsToLevel(-1);
      html.push("<hr>");
      continue;
    }

    // 多級標題 # / ## / ### / ####
    const hMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (hMatch) {
      flushParagraph();
      flushQuote();
      closeListsToLevel(-1);
      const depth = hMatch[1].length;
      const tag = `h${Math.min(6, depth + 2)}`;
      html.push(`<${tag} class="md-h${depth}">${renderInline(hMatch[2])}</${tag}>`);
      continue;
    }

    // 引言 >
    const bqMatch = trimmed.match(/^>\s?(.*)$/);
    if (bqMatch) {
      flushParagraph();
      closeListsToLevel(-1);
      quoteLines.push(bqMatch[1]);
      continue;
    } else {
      flushQuote();
    }

    // 清單（支援多層縮排 + 核取方塊）
    const expanded = line.replace(/\t/g, "  ");
    const taskMatch = expanded.match(/^( *)[-*]\s+\[([ xX])\]\s+(.+)$/);
    const ulMatch = !taskMatch ? expanded.match(/^( *)[-*]\s+(.+)$/) : null;
    const olMatch = !taskMatch && !ulMatch ? expanded.match(/^( *)\d+\.\s+(.+)$/) : null;

    if (taskMatch || ulMatch || olMatch) {
      flushParagraph();
      const rawSpaces = (taskMatch || ulMatch || olMatch)[1].length;
      const level = Math.floor(rawSpaces / 2);
      const tag = olMatch ? "ol" : "ul";

      // 關閉比目前層級更深的清單
      closeListsToLevel(level);

      // 若同層級但清單類型不同（ul <-> ol），先關閉再重開
      if (
        listStack.length > 0 &&
        listStack[listStack.length - 1].level === level &&
        listStack[listStack.length - 1].tag !== tag
      ) {
        const old = listStack.pop();
        html.push(`</${old.tag}>`);
      }

      // 開啟新層級
      if (listStack.length === 0 || listStack[listStack.length - 1].level < level) {
        listStack.push({ tag, level });
        html.push(`<${tag}>`);
      }

      if (taskMatch) {
        const checked = taskMatch[2].toLowerCase() === "x";
        const content = renderInline(taskMatch[3]);
        html.push(
          `<li class="md-task"><input type="checkbox" disabled ${checked ? "checked" : ""}><span>${content}</span></li>`
        );
      } else {
        const content = renderInline((ulMatch || olMatch)[2]);
        html.push(`<li>${content}</li>`);
      }
      continue;
    }

    closeListsToLevel(-1);
    paraLines.push(line);
  }

  if (inCode) {
    html.push(`<pre><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
  }
  flushParagraph();
  flushQuote();
  closeListsToLevel(-1);

  return html.join("");
}
