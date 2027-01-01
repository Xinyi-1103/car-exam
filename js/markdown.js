// 輕量級、防 XSS 的 Markdown 渲染器（供個人考點筆記使用）
function escapeHtml(str) {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function renderInline(text) {
  let out = escapeHtml(text);

  // 行內程式碼 `code`
  out = out.replace(/`([^`]+)`/g, "<code>$1</code>");
  // 安全連結 [文字](https://...)
  out = out.replace(
    /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
    '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>'
  );
  // 粗體 **text** 或 __text__
  out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/__([^_]+)__/g, "<strong>$1</strong>");
  // 刪除線 ~~text~~
  out = out.replace(/~~([^~]+)~~/g, "<del>$1</del>");
  // 斜體 *text*
  out = out.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>");

  return out;
}

export function renderMarkdown(raw) {
  const src = String(raw || "").replace(/\r\n?/g, "\n").trim();
  if (!src) return "";

  const lines = src.split("\n");
  const html = [];
  let inUl = false;
  let inOl = false;
  let inCode = false;
  let codeLines = [];
  let paraLines = [];

  const flushParagraph = () => {
    if (paraLines.length === 0) return;
    html.push(`<p>${paraLines.map(renderInline).join("<br>")}</p>`);
    paraLines = [];
  };

  const closeLists = () => {
    if (inUl) {
      html.push("</ul>");
      inUl = false;
    }
    if (inOl) {
      html.push("</ol>");
      inOl = false;
    }
  };

  for (const line of lines) {
    if (line.trim().startsWith("```")) {
      flushParagraph();
      closeLists();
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
      closeLists();
      continue;
    }

    // 分隔線 ---
    if (/^(-{3,}|\*{3,})$/.test(trimmed)) {
      flushParagraph();
      closeLists();
      html.push("<hr>");
      continue;
    }

    // 標題 # / ## / ###
    const hMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (hMatch) {
      flushParagraph();
      closeLists();
      const level = Math.min(4, hMatch[1].length + 2); // h3..h5 避免干擾頁面主標題層級
      html.push(`<h${level}>${renderInline(hMatch[2])}</h${level}>`);
      continue;
    }

    // 引言 >
    const bqMatch = trimmed.match(/^>\s?(.*)$/);
    if (bqMatch) {
      flushParagraph();
      closeLists();
      html.push(`<blockquote>${renderInline(bqMatch[1])}</blockquote>`);
      continue;
    }

    // 無序清單 - / *
    const ulMatch = trimmed.match(/^[-*]\s+(.+)$/);
    if (ulMatch) {
      flushParagraph();
      if (inOl) {
        html.push("</ol>");
        inOl = false;
      }
      if (!inUl) {
        html.push("<ul>");
        inUl = true;
      }
      html.push(`<li>${renderInline(ulMatch[1])}</li>`);
      continue;
    }

    // 有序清單 1.
    const olMatch = trimmed.match(/^\d+\.\s+(.+)$/);
    if (olMatch) {
      flushParagraph();
      if (inUl) {
        html.push("</ul>");
        inUl = false;
      }
      if (!inOl) {
        html.push("<ol>");
        inOl = true;
      }
      html.push(`<li>${renderInline(olMatch[1])}</li>`);
      continue;
    }

    closeLists();
    paraLines.push(trimmed);
  }

  if (inCode) {
    html.push(`<pre><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
  }
  flushParagraph();
  closeLists();

  return html.join("");
}
