/**
 * A small, safe Markdown renderer. Input is escaped before any formatting is
 * applied, so model output can never inject HTML or scripts.
 *
 * Supports: headings, bold / italic / strike / highlight, inline code (with
 * its contents protected from further formatting), fenced code, links,
 * autolinks, blockquotes, ordered / unordered / task lists, tables with
 * alignment, hard breaks, rules, and a branded "NEXT REP" callout that the
 * coaching contract emits at the end of every answer.
 */

const ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

function esc(text) {
  return String(text ?? "").replace(/[&<>"']/g, (char) => ESCAPES[char]);
}

function inline(text) {
  // 1. Extract code spans first so no formatting regex can reach inside them.
  //    "@@cN@@" placeholders survive escaping and are ignored by every other
  //    rule below, then restored as <code> at the very end.
  const codes = [];
  let out = String(text ?? "").replace(/`([^`]+)`/g, (_match, code) => {
    codes.push(code);
    return `@@c${codes.length - 1}@@`;
  });

  out = esc(out);

  // 2. Autolinks: bare URLs preceded by whitespace or start of input. The
  //    boundary deliberately excludes "(" so a markdown-link destination is
  //    not double-linked before the link rule runs.
  out = out.replace(
    /(^|[\s])((?:https?:\/\/)[^\s<)]+[^\s<).,;:!?])/g,
    (_match, pre, url) =>
      `${pre}<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`,
  );

  // 3. Markdown links.
  out = out.replace(
    /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
    '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>',
  );

  // 4. Emphasis: bold before italic so "**" is not eaten by the "*" rule.
  out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/__([^_]+)__/g, "<strong>$1</strong>");
  out = out.replace(/(^|[\s(])\*([^*\n]+)\*/g, "$1<em>$2</em>");
  out = out.replace(/~~([^~]+)~~/g, "<del>$1</del>");
  out = out.replace(/==([^=]+)==/g, "<mark>$1</mark>");

  // 5. Restore code spans (escaped, so safe).
  out = out.replace(/@@c(\d+)@@/g, (_match, index) => `<code>${esc(codes[Number(index)])}</code>`);
  return out;
}

function splitRow(line) {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

// Alignment classifier for a table separator row like |:---|:---:|---:|
function alignCells(separatorRow) {
  return splitRow(separatorRow).map((cell) => {
    const left = /^:/.test(cell);
    const right = /:$/.test(cell);
    if (left && right) return "center";
    if (right) return "right";
    if (left) return "left";
    return "";
  });
}

const BLOCK_START = /^(#{1,4}\s|```|\s*>|\s*([-*+])\s+|\s*\d+[.)]\s+|\s*[-*+] \[[ xX]\]\s+|.*\|.*\|)/;

const NEXT_REP_RE = /^\s*(?:\*{1,2}|_?)?NEXT REP\b\s*(?:\*{1,2}|_?)?\s*[—–-]?\s*(.*)$/i;

export function renderMarkdown(source) {
  const lines = String(source ?? "").replace(/\r\n?/g, "\n").split("\n");
  const out = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];

    // Fenced code.
    if (/^```/.test(line.trim())) {
      const language = line.trim().slice(3).trim();
      const buffer = [];
      index += 1;
      while (index < lines.length && !/^```/.test(lines[index].trim())) {
        buffer.push(lines[index]);
        index += 1;
      }
      index += 1;
      out.push(
        `<pre><code${language ? ` data-lang="${esc(language)}"` : ""}>${esc(buffer.join("\n"))}</code></pre>`,
      );
      continue;
    }

    if (!line.trim()) {
      index += 1;
      continue;
    }

    const heading = /^(#{1,4})\s+(.*)$/.exec(line);
    if (heading) {
      const level = Math.min(4, heading[1].length);
      out.push(`<h${level}>${inline(heading[2])}</h${level}>`);
      index += 1;
      continue;
    }

    if (/^\s*([-*_])\1{2,}\s*$/.test(line)) {
      out.push("<hr>");
      index += 1;
      continue;
    }

    if (/^\s*>\s?/.test(line)) {
      const buffer = [];
      while (index < lines.length && /^\s*>\s?/.test(lines[index])) {
        buffer.push(lines[index].replace(/^\s*>\s?/, ""));
        index += 1;
      }
      out.push(`<blockquote>${inline(buffer.join(" "))}</blockquote>`);
      continue;
    }

    // Tables (header row + separator row).
    if (
      /^\s*\|.*\|\s*$/.test(line) &&
      index + 1 < lines.length &&
      /^\s*\|?[\s:\-|]+\|?\s*$/.test(lines[index + 1])
    ) {
      const head = splitRow(line);
      const aligns = alignCells(lines[index + 1]);
      index += 2;
      const rows = [];
      while (index < lines.length && /^\s*\|.*\|\s*$/.test(lines[index])) {
        rows.push(splitRow(lines[index]));
        index += 1;
      }
      const th = head
        .map((cell, i) => `<th${aligns[i] ? ` class="ta-${aligns[i]}"` : ""}>${inline(cell)}</th>`)
        .join("");
      const tbody = rows
        .map(
          (row) =>
            `<tr>${row
              .map((cell, i) => `<td${aligns[i] ? ` class="ta-${aligns[i]}"` : ""}>${inline(cell)}</td>`)
              .join("")}</tr>`,
        )
        .join("");
      out.push(`<table><thead><tr>${th}</tr></thead><tbody>${tbody}</tbody></table>`);
      continue;
    }

    // Task lists: - [ ] / - [x]
    if (/^\s*[-*+] \[[ xX]\]\s+/.test(line)) {
      const buffer = [];
      while (index < lines.length && /^\s*[-*+] \[[ xX]\]\s+/.test(lines[index])) {
        const match = /^\s*[-*+] \[([ xX])\]\s+(.*)$/.exec(lines[index]);
        buffer.push({ done: match[1].toLowerCase() === "x", text: match[2] });
        index += 1;
      }
      out.push(
        `<ul class="task-list">${buffer
          .map(
            (item) =>
              `<li class="task-item${item.done ? " task-done" : ""}"><span class="task-check" aria-hidden="true">${
                item.done ? "✓" : ""
              }</span><span>${inline(item.text)}</span></li>`,
          )
          .join("")}</ul>`,
      );
      continue;
    }

    // Unordered list.
    if (/^\s*[-*+]\s+/.test(line)) {
      const buffer = [];
      while (index < lines.length && /^\s*[-*+]\s+/.test(lines[index])) {
        buffer.push(lines[index].replace(/^\s*[-*+]\s+/, ""));
        index += 1;
      }
      out.push(`<ul>${buffer.map((item) => `<li>${inline(item)}</li>`).join("")}</ul>`);
      continue;
    }

    // Ordered list.
    if (/^\s*\d+[.)]\s+/.test(line)) {
      const buffer = [];
      while (index < lines.length && /^\s*\d+[.)]\s+/.test(lines[index])) {
        buffer.push(lines[index].replace(/^\s*\d+[.)]\s+/, ""));
        index += 1;
      }
      out.push(`<ol>${buffer.map((item) => `<li>${inline(item)}</li>`).join("")}</ol>`);
      continue;
    }

    // NEXT REP callout — the coaching contract's closing line, made visible.
    const nextRep = NEXT_REP_RE.exec(line);
    if (nextRep) {
      const buffer = [nextRep[1]];
      index += 1;
      while (
        index < lines.length &&
        lines[index].trim() &&
        !BLOCK_START.test(lines[index]) &&
        !/^NEXT REP\b/i.test(lines[index].trim())
      ) {
        buffer.push(lines[index]);
        index += 1;
      }
      const body = buffer.join(" ").trim();
      out.push(
        `<div class="nextrep"><span class="nextrep-label">NEXT REP</span><span class="nextrep-text">${inline(
          body,
        )}</span></div>`,
      );
      continue;
    }

    // Paragraph.
    const paragraph = [line];
    index += 1;
    while (index < lines.length && lines[index].trim() && !BLOCK_START.test(lines[index])) {
      paragraph.push(lines[index]);
      index += 1;
    }
    out.push(`<p>${paragraph.map((item) => inline(item)).join("<br>")}</p>`);
  }

  return out.join("");
}

export function markdownBlock(source) {
  const wrapper = document.createElement("div");
  wrapper.className = "md";
  wrapper.innerHTML = renderMarkdown(source);
  return wrapper;
}

export function plainText(source, limit = 200) {
  const text = String(source ?? "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/==([^=]+)==/g, "$1")
    .replace(/[#>*_~|]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > limit ? `${text.slice(0, limit).trimEnd()}…` : text;
}
