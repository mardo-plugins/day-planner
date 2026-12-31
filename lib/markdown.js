// Offsets stay in UTF-16. A NUL mask cannot introduce new Markdown syntax
// or turn a code span before a timestamp into ordinary indentation.
function maskCode(lines, runs) {
  const next = new Map();
  for (let i = runs.length - 1; i >= 0; i--) {
    const run = runs[i];
    if (!run.width) continue;
    run.end = next.get(run.width);
    next.set(run.width, i);
  }
  // Assemble each affected row once, even with thousands of code spans.
  let current = null, at = 0;
  const parts = [];
  function finishRow() {
    if (!current) return;
    parts.push(current.text.slice(at));
    current.text = parts.join("");
    parts.length = at = 0;
  }
  for (let i = 0; i < runs.length; i++) {
    const open = runs[i];
    // An inline comment can contain unmatched backticks. Give the first
    // opener precedence so a comment inside a code span stays literal too.
    if (!open.width) {
      while (runs[i + 1]?.line === open.line && runs[i + 1].col < open.until) i++;
      continue;
    }
    if (open.escaped || open.end === undefined) continue;
    const close = runs[open.end];
    for (let n = open.line; n <= close.line; n++) {
      const row = lines[n];
      const a = n === open.line ? open.col : 0;
      const b = n === close.line ? close.col + close.width : row.text.length;
      if (row !== current) {
        finishRow();
        current = row;
      }
      parts.push(row.text.slice(at, a), "\0".repeat(b - a));
      at = b;
    }
    i = open.end;
  }
  finishRow();
  runs.length = 0;
}

export function markdown(source) {
  const lines = [], runs = [];
  const endings = /\r\n|\r|\n/g;
  let start = 0, fence = "", fenceDepth = 0, fenceIndent = 0, comment = false, yaml = false, yamlEnd = -1;
  while (start <= source.length) {
    const eol = endings.exec(source);
    const to = eol ? eol.index : source.length;
    const raw = source.slice(start, to);
    const line = lines.length;
    const row = { line, from: start, to, raw, text: raw };
    lines.push(row);
    if (line === 0 && /^\uFEFF?---[ \t]*$/.test(raw)) {
      yaml = true;
      row.text = null;
    } else if (yaml) {
      row.text = null;
      if (/^(?:---|\.\.\.)[ \t]*$/.test(raw)) {
        yaml = false;
        yamlEnd = line;
      }
    } else {
      if (line === 0 && raw[0] === "\uFEFF") row.text = " " + raw.slice(1);
      // A marker inside a quoted example or list cannot close an outer
      // fence. A quote-scoped fence ends when its container ends.
      const quote = /^(?:[ \t]*>)+[ \t]?/.exec(row.text);
      const depth = quote ? quote[0].split(">").length - 1 : 0;
      if (depth < fenceDepth) fence = "";
      const rest = quote ? row.text.slice(quote[0].length) : row.text;
      const marker = /^([ \t]*)((?:[-+*]|\d+[.)])[ \t]+)?(`{3,}|~{3,})(.*)$/.exec(rest);
      const indent = marker && marker[1].replace(/\t/g, "    ").length;
      if (fence) {
        if (depth === fenceDepth && marker && !marker[2] && indent <= fenceIndent &&
            marker[3].startsWith(fence) && !marker[4].trim()) fence = "";
        row.text = null;
      } else if (comment || (!quote && row.text.trimStart().startsWith("<!--"))) {
        comment = !row.text.includes("-->");
        row.text = null;
      } else if (quote) {
        // Quoted examples must not attach as notes or mask later code spans.
        row.text = null;
      } else if (marker && (marker[3][0] === "~" || !marker[4].includes("`"))) {
        fence = marker[3];
        fenceDepth = depth;
        // Four spaces inside a top-level fence make the marker literal.
        fenceIndent = marker[2] ? indent + marker[2].length + 3 : Math.max(3, indent);
        row.text = null;
      }
      if (row.text === null || !raw.trim()) {
        if (runs.length) maskCode(lines, runs);
      } else if (raw.includes("`")) {
        const re = /`+|<!--/g;
        let m, until = 0;
        while ((m = re.exec(raw))) {
          const escaped = escapedAt(raw, m.index);
          if (m[0] === "<!--") {
            if (escaped || until < 0) continue;
            if (m.index >= until) {
              const close = raw.indexOf("-->", re.lastIndex);
              until = close < 0 ? -1 : close + 3;
            }
            if (until > 0) runs.push({ line, col: m.index, width: 0, until });
          } else runs.push({ line, col: m.index, width: m[0].length, escaped });
        }
      }
    }
    if (!eol) break;
    start = endings.lastIndex;
  }
  if (runs.length) maskCode(lines, runs);
  return { lines, yamlEnd };
}

export function plain(text) {
  return text.replace(/[ \t\0]+/g, " ").trim();
}

export function escapedAt(text, pos) {
  let i = pos;
  while (i && text[i - 1] === "\\") i--;
  return (pos - i) % 2 === 1;
}

export function clip(text, limit) {
  if (text.length <= limit) return text;
  const last = text.charCodeAt(limit - 1);
  return text.slice(0, last >= 0xd800 && last <= 0xdbff ? limit - 1 : limit);
}
