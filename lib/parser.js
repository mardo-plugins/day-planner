import { escapedAt, markdown, plain } from "./markdown.js";

export function bounds(settings = {}) {
  const { dayStartHour: a, dayEndHour: b } = settings;
  const start = Number.isInteger(a) && a >= 0 && a < 24 ? a * 60 : 480;
  let end = Number.isInteger(b) && b >= 0 && b <= 24 ? b * 60 : 1080;
  if (end <= start) end += 1440;
  return { start, end };
}

const clock = /^(\d{1,2})(?:[:.](\d{2}))?(?:([ \t]*)([ap]m))?$/i;

export function minutes(token, allowEnd = false) {
  const m = clock.exec(token);
  if (!m || (!m[2] && !m[4])) return null;
  let hour = Number(m[1]);
  const minute = Number(m[2] || 0);
  if (minute > 59) return null;
  if (m[4]) {
    if (hour < 1 || hour > 12) return null;
    hour = hour % 12 + (m[4][0].toLowerCase() === "p" ? 12 : 0);
  } else if (hour >= 24 && !(allowEnd && hour === 24 && minute === 0)) {
    return null;
  }
  return hour * 60 + minute;
}

export function formatTime(value, sample = "00:00") {
  const m = clock.exec(sample);
  const time = ((value % 1440) + 1440) % 1440;
  const hour = Math.floor(time / 60);
  const min = time % 60;
  const digits = String(m[4] ? hour % 12 || 12 : hour).padStart(m[1].length, "0");
  const tail = m[2] || min ? (sample.includes(".") ? "." : ":") + String(min).padStart(2, "0") : "";
  if (!m[4]) return digits + tail;
  const period = hour < 12 ? "a" : "p";
  return digits + tail + m[3] + (/[AP]/.test(m[4][0]) ? period.toUpperCase() : period) + m[4][1];
}

const prefix = /^([ \t]*)(?:[-+*]|\d{1,9}[.)])[ \t]+(?:\[([ xX])\][ \t]+)?/;
// A malformed meridiem must not backtrack into a valid 24-hour prefix.
const stamp = /^(?:\d{1,2}[:.]\d{2}(?:[ \t]*[ap]m|(?![ \t]*[ap]m\b))|\d{1,2}[ \t]*[ap]m)(?=$|[ \t\-–—])/i;
const separator = /^[ \t]*[-–—][ \t]*/;
const tag = /(^|[ \t])#([^\s#,;:!?()[\]{}<>"'`\\]+)/g;

// Strip metadata only from display strings. The source row and both clock
// offsets must still refer to the original Markdown when a block is shifted.
export function displayText(text) {
  let from = 0, result = "";
  for (let i = text.indexOf("<!--"); i >= 0; i = text.indexOf("<!--", i)) {
    if (escapedAt(text, i)) { i += 4; continue; }
    const close = text.indexOf("-->", i + 4);
    if (close < 0) break;
    result += text.slice(from, i);
    from = i = close + 3;
  }
  return plain(result + text.slice(from));
}

// null is ordinary prose, false is a rejected time block. Never attach a
// rejected sub-item to an earlier event's calendar description.
// Duration-only rows are anchored to the preceding end (or the workday
// start). Retain the original insertion point for subsequent clock edits.
const span = /^(?:(\d{1,4})h(?:[ \t]*(\d{1,3})m)?|(\d{1,4})m)(?=$|[ \t])/i;
const spanMinutes = m => Number(m[1] || 0)*60 + Number(m[2] || m[3] || 0);

function parseLine(row, diagnostics, anchor) {
  const head = prefix.exec(row.text) || (/^\d{1,2}[:.]\d{2}[ \t]*[-–—][ \t]*\d{1,2}[:.]/.test(row.text) ? ["",""] : null);
  if (!head) return null;
  function reject(code, message) {
    diagnostics?.push({ line: row.line, code, message });
    return false;
  }
  let pos = head[0].length, dataview = false;
  const leading = /^(?:#[^ \t]+[ \t]+)+/.exec(row.text.slice(pos));
  if (leading) pos += leading[0].length;
  // Normalize Dataview labels into whitespace of the same UTF-16 length.
  // Edits still target only the two actual clocks in the original line.
  if (row.text[pos] === "[") {
    const dv = /^(\[startTime::[ \t]*)(\d{1,2}:\d\d)(\](?:[ \t]+\[endTime::[ \t]*(\d{1,2}:\d\d)\])?)/i.exec(row.text.slice(pos));
    if (!dv) return null;
    dataview = true;
    const end = pos+dv[0].length;
    pos += dv[1].length;
    const middle = dv[4] ? "-"+ " ".repeat(dv[3].length-dv[4].length-2)+dv[4] : "";
    row = {...row,text:row.text.slice(0,pos)+dv[2]+middle+" "+row.text.slice(end)};
  }
  const rest = row.text.slice(pos);
  const first = stamp.exec(rest);
  const spanOnly = !first && head[2] && span.exec(rest);
  if (!first && !spanOnly) return /^\d{1,2}:\d/.test(rest)
    ? reject("invalid-start", "Invalid start time. Block skipped.") : null;
  const start = spanOnly ? anchor : minutes(first[0]);
  if (start === null) return reject("invalid-start", "Invalid start time. Block skipped.");
  const startText = spanOnly ? "" : first[0];
  let cursor = pos + startText.length;
  const dash = separator.exec(row.text.slice(cursor));
  let end = null, endRange = null, endText = null;
  if (dash) {
    cursor += dash[0].length;
    const rest = row.text.slice(cursor);
    const second = stamp.exec(rest);
    if (second) {
      endText = second[0];
      end = minutes(endText, true);
      if (end === null) return reject("invalid-end", "Invalid end time. Block skipped.");
      if (end === start) return reject("zero-duration", "Equal start and end times. Block skipped.");
      endRange = [row.from + cursor, row.from + cursor + endText.length];
      cursor += endText.length;
      if (/^[ \t]*[-–—][ \t]*\d{1,2}(?::|[ \t]*[ap]m\b)/i.test(row.text.slice(cursor))) {
        return reject("invalid-end", "Multiple end times. Block skipped.");
      }
      if (end < start) {
        end += 1440;
        if (end - start > 720) diagnostics?.push({ line: row.line, code: "inverted-range",
          message: "End precedes start. Check this overnight block of more than 12 hours." });
      }
    } else if (/^(?:[+\-–—][ \t]*)?\d+(?::|[ \t]*[ap]m\b|[ \t]*$)/i.test(rest)) {
      return reject("invalid-end", "Invalid end time. Block skipped.");
    }
  }
  if (startText.includes(".") && !endRange) return null;
  const tail = row.text.slice(cursor).trimStart();
  const duration = end === null && span.exec(tail);
  if (duration) {
    const length = spanMinutes(duration);
    if (!length || length > 1440 || start+length > 4320)
      return reject("invalid-duration", "Use a duration from 1m to 24h.");
    end = start + length;
    cursor = row.text.length - tail.length + duration[0].length;
  }
  let tags = [], title = displayText((leading ? leading[0] : "") + row.text.slice(cursor));
  if (title.includes("#")) {
    const seen = new Set();
    title = plain(title.replace(tag, (_, space, name) => {
      let length = name.length;
      while (length && name[length - 1] === ".") length--;
      if (length) seen.add(name.slice(0, length));
      return space;
    }));
    tags = [...seen];
  }
  return {
    line: row.line, character: pos, range: [row.from, row.to],
    startRange: [row.from + pos, row.from + pos + startText.length], endRange,
    startText, dataview, duration: !!duration, endText, start, end,
    completed: !!head[2] && head[2] !== " ", task: !!head[2],
    title: title || tags[0] || "Untitled block", tags, notes: [],
    indent: head[1].replace(/\t/g, "    ").length
  };
}

export function parseBlocks(source, settings = {}, diagnostics) {
  const length = settings.defaultBlockMinutes;
  const fallback = Number.isInteger(length) && length > 0 && length <= 1440 ? length : 30;
  const { start, end } = bounds(settings);
  const evening = end > 1440 ? Math.min(start, 1080) : 1080;
  const blocks = [], pending = [];
  let parent = null, previous = null;
  const heading = typeof settings.heading === "string" ? settings.heading.trim().replace(/^#+[ \t]*/, "").toLowerCase() : "";
  let level = 0;
  for (const row of markdown(source).lines) {
    if (!row.text) continue;
    if (heading) {
      const hdr = /^ {0,3}(#{1,6})[ \t]+(\S.*)$/.exec(row.text);
      if (hdr) {
        if (hdr[1].length <= level) level = 0;
        if (hdr[2].trim().replace(/[ \t]#+$/, "").trimEnd().toLowerCase() === heading) level = hdr[1].length;
        parent = null;
        continue;
      }
      if (!level) continue;
    }
    // Remove the BOM for a bare first clock, keeping the source coordinates.
    if (row.line === 0 && row.raw[0] === "\uFEFF") {
      row.text = row.text.slice(1);
      row.from++;
    }
    const block = parseLine(row, diagnostics, previous ? previous.end ?? previous.start+fallback : start);
    if (block === false) { parent = null; continue; }
    if (!block) {
      if (parent && row.text.trim()) {
        const indent = /^[ \t]*/.exec(row.text)[0].replace(/\t/g, "    ").length;
        if (indent <= parent.indent) parent = null;
        else {
          const note = displayText(row.text.replace(/^[ \t]*[-+*][ \t]+/, ""));
          if (note) parent.notes.push(note);
        }
      }
      continue;
    }
    // Follow an evening-to-morning sequence, but keep evening entries on
    // the opening date even when an overlapping night is listed unsorted.
    const afterMidnight = previous && block.start < evening && (
      (previous.start >= 1080 && block.start < 360) ||
      (previous.end >= 1440 && block.start < previous.start &&
        (block.start < 720 || block.start <= previous.end - 1440)) ||
      (previous.start >= 1440 && block.start >= previous.start - 1440)
    );
    if (block.startText && (block.start < end - 1440 || afterMidnight)) {
      block.start += 1440;
      if (block.end !== null) block.end += 1440;
    }
    // The next strictly later start resolves every pending item below it.
    // A stack keeps runs of simultaneous or out-of-order items linear.
    while (pending.length && pending[pending.length - 1].start < block.start) {
      const open = pending.pop();
      open.end = block.start - open.start <= 1440 ? block.start : open.start + fallback;
    }
    if (block.end === null) pending.push(block);
    blocks.push(block);
    previous = parent = block;
  }
  for (const open of pending) open.end = open.start + fallback;
  return blocks;
}
