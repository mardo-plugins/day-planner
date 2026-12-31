import { displayText } from "./parser.js";

function clean(value) {
  // Drop forbidden controls and replace unpaired surrogates before counting bytes.
  return String(value).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(/[\ud800-\udfff]/gu, "\ufffd");
}

export function escapeText(value) {
  return clean(value).replace(/[\\,;]/g, "\\$&").replace(/\r\n?|\n/g, "\\n");
}

export function foldLine(line) {
  // At most three UTF-8 octets per UTF-16 unit, or one for ASCII.
  if (line.length <= 25 || (line.length <= 75 && !/[^\x00-\x7f]/.test(line))) return line;
  let bytes = 0, at = 0, start = 0;
  const parts = [];
  for (const ch of line) {
    const code = ch.codePointAt(0);
    const size = code < 128 ? 1 : code < 2048 ? 2 : code < 65536 ? 3 : 4;
    if (bytes + size > 75) {
      parts.push(line.slice(start, at));
      start = at;
      bytes = 1; // Continuation space counts towards the next 75 octets.
    }
    bytes += size;
    at += ch.length;
  }
  parts.push(line.slice(start));
  return parts.join("\r\n ");
}

export function localDate(date = new Date()) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0")].join("-");
}

export function validDate(day) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const base = new Date(day + "T00:00:00Z");
  return Number.isFinite(base.getTime()) && base.toISOString().slice(0, 10) === day;
}

function compact(d) {
  return d.toISOString().slice(0, 19).replace(/[-:]/g, "");
}

// An opaque source fingerprint keeps local filesystem paths out of the file.
function fingerprint(text) {
  let a = 2166136261, b = 5381;
  for (let i = 0; i < text.length; i++) {
    a = Math.imul(a ^ text.charCodeAt(i), 16777619);
    b = Math.imul(b, 33) ^ text.charCodeAt(i);
  }
  return (a >>> 0).toString(36) + "-" + (b >>> 0).toString(36);
}

export function exportICS(blocks, day, { source = "", now = new Date() } = {}) {
  if (!validDate(day)) throw new RangeError("Enter a valid date in YYYY-MM-DD format.");
  if (!blocks.length) throw new Error("No time blocks to export.");
  const base = Date.parse(day + "T00:00:00Z");
  const stamp = compact(now) + "Z";
  const prefix = day.replace(/-/g, "") + "-" + fingerprint(source);
  const out = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Mardo//Day Planner 1.0//EN",
    "CALSCALE:GREGORIAN"];
  const occurrences = new Map();
  const times = [];
  // Arithmetic in UTC avoids DST normalization. DTSTART/END are floating
  // wall-clock times, with no UTC suffix. DTSTAMP alone is an instant.
  function time(min) {
    if (times[min]) return times[min];
    const d = new Date(base + min * 60000);
    if (d.getUTCFullYear() > 9999) throw new RangeError("Calendar year out of range.");
    times[min] = compact(d);
    return times[min];
  }
  for (const b of blocks) {
    if (!Number.isSafeInteger(b.start) || !Number.isSafeInteger(b.end) ||
        b.start < 0 || b.end <= b.start || b.end > 4320) throw new RangeError("Invalid event time.");
    // Callers can also supply blocks directly, without going through parseBlocks.
    const title = b.title.includes("<!--") ? displayText(b.title) : b.title;
    const key = fingerprint(title);
    const index = (occurrences.get(key) || 0) + 1;
    occurrences.set(key, index);
    out.push("BEGIN:VEVENT", `UID:${prefix}-${key}-${index}@day-planner.mardo.local`,
      "DTSTAMP:" + stamp, "DTSTART:" + time(b.start), "DTEND:" + time(b.end),
      "SUMMARY:" + escapeText(title), "STATUS:CONFIRMED",
      "X-MARDO-COMPLETED:" + (b.completed ? "TRUE" : "FALSE"));
    if (b.notes && b.notes.length) out.push("DESCRIPTION:" + escapeText(b.notes.join("\n")));
    if (b.tags && b.tags.length) out.push("CATEGORIES:" + b.tags.map(escapeText).join(","));
    out.push("END:VEVENT");
  }
  out.push("END:VCALENDAR");
  return out.map(foldLine).join("\r\n") + "\r\n";
}
