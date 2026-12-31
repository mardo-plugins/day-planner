import { bounds, formatTime } from "./parser.js";

export function freeSlots(blocks, start = 480, end = 1080, minimum = 45) {
  if (end <= start) end += 1440;
  const slots = [];
  let cursor = start;
  function gap(to) {
    if (to > cursor && to - cursor >= minimum) {
      slots.push({ start: cursor, end: to, minutes: to - cursor });
    }
  }
  const intervals = [];
  for (const b of blocks) {
    if (!(b.end > b.start)) continue;
    const offset = b.start < end - 1440 ? 1440 : 0;
    intervals.push([b.start + offset, b.end + offset]);
  }
  intervals.sort((a, b) => a[0] - b[0]);
  for (const [a, b] of intervals) {
    if (a >= end) break;
    if (b <= cursor) continue;
    gap(a);
    cursor = b;
  }
  gap(end);
  return slots;
}

// Sweep half-open intervals. Counters stay exact even for thousands of
// simultaneous starts. Only the optional pair listing has a memory bound.
export function analyze(blocks, settings = {}, pairLimit = 10000) {
  const window = bounds(settings);
  const minFreeMinutes = Number.isInteger(settings.minFreeMinutes) && settings.minFreeMinutes >= 0 ?
    settings.minFreeMinutes : 45;
  const points = [], conflicts = [], active = new Set(), available = [];
  let plannedMinutes = 0, completedMinutes = 0, busyMinutes = 0;
  let conflictMinutes = 0, conflictCount = 0, pairMinutes = 0;
  const layout = blocks.map(({ start, end, completed }, index) => {
    // A zero-length interval would close before it opens in this sweep.
    // Keep the layout indexed by the caller's original block positions.
    if (end > start) {
      plannedMinutes += end - start;
      if (completed) completedMinutes += end - start;
      points.push({ time: start, index, kind: 1 }, { time: end, index, kind: 0 });
    }
    return { lane: 0, lanes: 1, count: 0, minutes: 0 };
  });
  points.sort((a, b) => a.time - b.time || a.kind - b.kind || a.index - b.index);
  let last = 0, opened = 0, closed = 0, lanes = 0;
  const cluster = [];
  for (const { time, index, kind } of points) {
    const n = active.size;
    if (n > 0) busyMinutes += time - last;
    if (n > 1) {
      conflictMinutes += time - last;
      pairMinutes += (time - last) * n * (n - 1) / 2;
    }
    last = time;
    const cell = layout[index];
    if (kind === 1) {
      conflictCount += n;
      if (conflicts.length < pairLimit) {
        for (const other of active) {
          const end = Math.min(blocks[other].end, blocks[index].end);
          conflicts.push({ a: other, b: index, start: time, end, minutes: end - time });
          if (conflicts.length >= pairLimit) break;
        }
      }
      cell.lane = available.length ? available.pop() : lanes++;
      cell.count = -closed - 1;
      cell.minutes = -conflictMinutes;
      cluster.push(index);
      active.add(index);
      opened++;
    } else {
      cell.count += opened;
      cell.minutes += conflictMinutes;
      closed++;
      active.delete(index);
      available.push(cell.lane);
      if (!active.size) {
        for (const i of cluster) layout[i].lanes = lanes;
        cluster.length = available.length = lanes = 0;
      }
    }
  }
  return {
    window, plannedMinutes, completedMinutes, plannedHours: plannedMinutes / 60,
    completedHours: completedMinutes / 60, busyMinutes, conflictCount,
    conflictMinutes, pairMinutes, conflicts, layout,
    minFreeMinutes, freeSlots: freeSlots(blocks, window.start, window.end, minFreeMinutes)
  };
}

export function selectedBlocks(blocks, [from, to]) {
  if (from > to) [from, to] = [to, from];
  return blocks.filter(b => b.range[1] >= from && (from === to || b.range[0] < to));
}

export function applyEdits(source, edits) {
  const pieces = [];
  let at = 0;
  for (const { range: [a, b], text } of edits) {
    if (!Number.isInteger(a) || !Number.isInteger(b) || a < at || b < a || b > source.length) {
      throw new Error("Invalid edit span");
    }
    pieces.push(source.slice(at, a), text);
    at = b;
  }
  pieces.push(source.slice(at));
  return pieces.join("");
}

export function shiftEdits(source, blocks, delta, { wrap = true, batch = true } = {}) {
  if (!Number.isInteger(delta) || Math.abs(delta) >= 1440) {
    throw new RangeError("Use a whole number of minutes between −1439 and 1439.");
  }
  const edits = [];
  function change(range, old, time) {
    if (source.slice(...range) !== old) throw new Error("Schedule changed. Try again.");
    if (delta) edits.push({ range, text: old ? formatTime(time + delta, old) : formatTime(time + delta) + " " });
  }
  for (const b of blocks) {
    // Equal clock endpoints erase an explicit 24-hour event on reparse.
    if (delta && b.endRange && b.end - b.start === 1440) {
      throw new RangeError("A full-day block must stay at 00:00–24:00.");
    }
    const midnight = Math.floor(b.start / 1440) * 1440;
    if (!wrap && (b.start + delta < midnight || b.start + delta >= midnight + 1440 ||
        ((b.endRange || b.duration) && b.end <= midnight + 1440 && b.end + delta > midnight + 1440))) {
      throw new RangeError("That shift crosses midnight. Choose a smaller move or select fewer blocks.");
    }
    change(b.startRange, b.startText, b.start);
    if (b.endRange) change(b.endRange, b.endText, b.end);
  }
  edits.sort((a, b) => a.range[0] - b.range[0]);
  return batch ? batchEdits(source, edits) : edits;
}

export function batchEdits(source, edits) {
  if (edits.length <= 512) return edits;
  // v1 caps an undo group at 512 records. Coalesce before the one doc.edit.
  const from = edits[0].range[0], to = edits[edits.length - 1].range[1];
  const relative = edits.map(({ range: [a, b], text }) => ({ range: [a - from, b - from], text }));
  return [{ range: [from, to], text: applyEdits(source.slice(from, to), relative) }];
}

// Only push through the collision chain. A gap absorbs delay, and completed
// work is immutable. Pin inferred ends so a reparse preserves every length.
export function cascadeEdits(source, blocks, range, minutes, batch = true) {
  if (!Number.isInteger(minutes) || minutes<1 || minutes>=1440) throw Error("Enter a delay of 1–1439 minutes.");
  const first = selectedBlocks(blocks,range)[0];
  if (!first || first.completed) throw Error("Choose a pending block.");
  const sorted = [...blocks].sort((a,b)=>a.start-b.start || a.line-b.line);
  const edits = [];
  let boundary = first.start+minutes;
  for (let i=sorted.indexOf(first); i<sorted.length; i++) {
    const b=sorted[i];
    if (b.start>=boundary) break;
    if (b.completed) throw Error("The delay reaches completed work. Move fewer minutes.");
    const delta=boundary-b.start;
    boundary=b.end+delta;
    if (!b.endRange && !b.duration && b.end-b.start===1440)
      throw Error("A full-day block cannot be delayed.");
    edits.push(...shiftEdits(source,[b],delta,{wrap:false}));
    if (!b.endRange && !b.duration) {
      const midnight = 1440*(1+Math.floor(b.start/1440));
      if (b.end <= midnight && boundary > midnight) throw Error("Delay would cross midnight.");
      edits[edits.length-1].text += (b.dataview ? "] [endTime:: " : "-") + formatTime(boundary);
    }
  }
  edits.sort((a,b)=>a.range[0]-b.range[0]);
  return batch ? batchEdits(source, edits) : edits;
}

export function textTimeline(data) {
  const rows = data.rows.map(row => {
    const offset = Math.floor((row.start-data.start)/30);
    const bar = " ".repeat(offset) + (row.index<0 ? "." : row.done ? "+" : "#").repeat(Math.ceil((row.end-row.start)/30));
    return row.label+" |"+bar.padEnd(Math.ceil((data.end-data.start)/30))+"| "+row.title+" "+row.badge;
  });
  return [data.day+" · "+data.planned+" planned · "+data.done+" done · "+data.budget,
    "30 min per column    # planned    + done    . free", ...rows].join("\n")+"\n";
}
