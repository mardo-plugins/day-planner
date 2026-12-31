import { formatTime } from "./parser.js";
import { analyze, freeSlots } from "./schedule.js";
import { localDate } from "./ics.js";
import { clip } from "./markdown.js";

function duration(value) {
  const h = Math.floor(value / 60), m = value % 60;
  return (h ? h + "h" : "") + (h && m ? " " : "") + (m || !h ? m + "m" : "");
}

function hue(tag) {
  if (!tag) return 0;
  let hash = 0;
  for (let i = 0; i < tag.length; i++) hash = (Math.imul(hash, 31) + tag.charCodeAt(i)) | 0;
  return 1 + Math.abs(hash % 6);
}

export function nowMinute(day, date = new Date()) {
  const offset = Date.parse(localDate(date) + "T00:00:00Z") - Date.parse(day + "T00:00:00Z");
  return offset / 60000 + date.getHours() * 60 + date.getMinutes();
}

export function timelineData(blocks, settings, day, version) {
  const a = analyze(blocks, settings, 0);
  const rows = [];
  let start = a.window.start, end = a.window.end, dense = false;
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (settings.showCompleted === false && b.completed) continue;
    const cell = a.layout[i];
    if (cell.lanes > 4 || b.end - b.start < 6) dense = true;
    start = Math.min(start, Math.floor(b.start / 60) * 60);
    end = Math.max(end, Math.ceil(b.end / 60) * 60);
    const label = formatTime(b.start) + "–" + formatTime(b.end) +
      (b.end >= 1440 ? " +" + Math.floor(b.end / 1440) : "");
    const title = (b.completed ? "✓ " : "") + b.title;
    const badge = cell.count ? "⚠ " + cell.minutes + "m" : "";
    const tags = b.tags.map(t => "#" + t).join(" ");
    rows.push({ start: b.start, end: b.end, lane: cell.lane, lanes: cell.lanes,
      index: i, title: clip(title, 300), done: b.completed, badge, label,
      hue: hue(b.tags[0]), detail: clip([label, title, tags, badge, ...b.notes.slice(0, 5)]
        .filter(Boolean).join("\n"), 900) });
  }
  const gaps = a.freeSlots.map(g => ({
    start: g.start, end: g.end, lane: 0, lanes: 1, index: -1,
    title: "Free · " + duration(g.minutes), label: formatTime(g.start) + "–" + formatTime(g.end) + (g.end >= 1440 ? " +1" : ""),
    detail: "Available focus time", hue: 0, done: false, badge: ""
  }));
  rows.push(...gaps);
  rows.sort((x, y) => x.start - y.start || x.index - y.index);
  const hours = [];
  for (let t = start; t <= end; t += 60) hours.push(formatTime(t) + (t >= 1440 ? "+" : ""));
  const reserve = Number.isFinite(settings.breakMinutes) ?
    Math.max(0,Math.min(1440,Math.floor(settings.breakMinutes))) : 0;
  const free = freeSlots(blocks,a.window.start,a.window.end,1).reduce((n,g)=>n+g.minutes,0);
  const budget = reserve>free ? duration(reserve-free)+" short for breaks" :
    duration(reserve)+" breaks · "+duration(free-reserve)+" unallocated";
  return { day, version, start, end, hours, rows, dense, budget, now: nowMinute(day),
    planned: duration(a.plannedMinutes), done: duration(a.completedMinutes),
    conflicts: a.conflictCount, free: gaps.length, minFreeMinutes: a.minFreeMinutes, empty: blocks.length === 0 };
}

// This function is embedded verbatim in a static module script. The only
// source of document content is item.data, never HTML or script interpolation.
export function mountTimeline(root, bridge) {
  const find = s => root.querySelector(s);
  const scroll = find(".viewport"), sheet = find(".sheet"), now = find(".now");
  const mode = find(".mode");
  const text = el => el.appendChild(document.createTextNode(""));
  const labels = ["day", "planned", "done", "conflicts", "free", "notice", "budget"].map(k => text(find("." + k)));
  const modeText = text(mode);
  const palette = ["var(--mardo-accent)", "#259681", "#bb7c28", "#9874d2", "#498bc5", "#d76773", "#77973d"];
  const slots = [], ticks = [];
  function create(tag, cls, parent) {
    const el = document.createElement(tag);
    el.className = cls;
    parent.appendChild(el);
    return el;
  }
  for (let i = 0; i < 74; i++) {
    const el = create("span", "tick", sheet);
    el.hidden = true;
    ticks.push({ el, label: text(el) });
  }
  for (let i = 0; i < 192; i++) {
    const el = create("button", "block", sheet);
    el.hidden = true;
    el.type = "button";
    el.tabIndex = -1;
    slots.push({ el, badge: text(create("b", "", el)), title: text(create("strong", "", el)),
      label: text(create("small", "", el)), key: null });
  }
  let data, dirty = 0, scheduled = false, list = false, preference = null;
  let selected = -1, jump = false, action = null, frame = 0;
  function request(bit) {
    dirty |= bit;
    if (!scheduled) {
      scheduled = true;
      requestAnimationFrame(render);
    }
  }
  function receive() {
    if (!root.data) return;
    // Settings can remove or reorder rows without changing the editor version.
    if (!data || data.version !== root.data.version ||
        (selected >= 0 && (data.rows[selected]?.index !== root.data.rows[selected]?.index || data.rows[selected]?.start !== root.data.rows[selected]?.start))) {
      selected = -1;
      jump = false;
      action = null;
    }
    data = root.data;
    list = preference === null ? data.dense : preference;
    request(3);
  }
  function send(op, index) {
    action = { op, index, version: data.version };
    request(4);
  }
  root.addEventListener("mardodata", receive);
  scroll.addEventListener("scroll", () => request(1), { passive: true });
  window.addEventListener("resize", () => request(1));
  root.addEventListener("mousedown", e => {
    const button = e.target.closest("button");
    if (!button || button.classList.contains("block")) {
      if (button) e.preventDefault();
      scroll.focus({ preventScroll: true });
    }
  });
  root.addEventListener("click", e => {
    if (!data) return;
    const button = e.target.closest("button");
    if (!button) return;
    e.preventDefault();
    e.stopPropagation();
    if (button === mode) {
      list = preference = !list;
      selected = -1;
      jump = true;
      request(3);
    } else if (button.classList.contains("block")) {
      if (button.idx >= 0 && button.version === data.version) send("jump", button.idx);
    } else send(button.name, -1);
  });
  document.addEventListener("keydown", e => {
    if (!data || e.target.closest("input,button,textarea")) return;
    if (e.key === "Enter" && selected >= 0) {
      e.preventDefault();
      send("jump", data.rows[selected].index);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      let i = selected < 0 && step < 0 ? data.rows.length : selected;
      while ((i += step) >= 0 && i < data.rows.length) {
        if (data.rows[i].index >= 0) {
          selected = i;
          jump = true;
          request(1);
          break;
        }
      }
    }
  });
  function render() {
    const flags = dirty;
    scheduled = false;
    dirty = 0;
    if (!data) return;
    const height = scroll.clientHeight, width = scroll.clientWidth;
    let y = scroll.scrollTop;
    const scale = 2.5, step = 56;
    const rows = data.rows;
    if (flags & 2) {
      labels[0].nodeValue = data.day;
      labels[1].nodeValue = data.planned;
      labels[2].nodeValue = data.done;
      labels[3].nodeValue = data.conflicts + (data.conflicts === 1 ? " conflict" : " conflicts");
      labels[4].nodeValue = data.free + " free ≥ " + data.minFreeMinutes + "m";
      labels[5].nodeValue = data.notice || (data.empty ? "Try  - 09:00-10:30 Deep work" : "");
      labels[6].nodeValue = data.budget;
      modeText.nodeValue = list ? "Grid" : "List";
      sheet.className = list ? "sheet agenda" : "sheet";
      sheet.style.height = (list ? step * rows.length : (data.end - data.start) * scale + 24) + "px";
      for (let i = 0; i < ticks.length; i++) {
        const tick = ticks[i];
        tick.el.hidden = list || i >= data.hours.length;
        if (!tick.el.hidden) {
          tick.label.nodeValue = data.hours[i];
          tick.el.style.transform = "translate3d(0," + (i * scale * 60) + "px,0)";
        }
      }
      now.hidden = list || data.now < data.start || data.now >= data.end;
      now.style.transform = "translate3d(0," + ((data.now - data.start) * scale) + "px,0)";
    }
    if (jump) {
      const pos = selected < 0 ? 0 : list ? step * selected : (rows[selected].start - data.start) * scale;
      scroll.scrollTop = y = Math.max(0, pos - height / 3);
      jump = false;
    }
    frame++;
    let used = 0;
    const left = list ? 0 : 45;
    for (let i = list ? Math.max(0, Math.floor(y / step) - 2) : 0; i < rows.length; i++) {
      const r = rows[i];
      const top = list ? step * i : (r.start - data.start) * scale + 8;
      const h = list ? 53 : Math.max(3, (r.end - r.start) * scale - 2);
      if (top > y + height + 100 || used === slots.length) break;
      if (top + h < y - 100) continue;
      let index = i % slots.length;
      // A long block can share the viewport with much later rows.
      while (slots[index].seen === frame) index = (index + 1) % slots.length;
      const slot = slots[index], el = slot.el;
      slot.seen = frame;
      used++;
      const w = (width - left - 6) / (list ? 1 : r.lanes);
      const focus = selected === i;
      if (slot.key === r && slot.w === w && slot.focus === focus && slot.list === list) continue;
      slot.key = r;
      slot.w = w;
      slot.focus = focus;
      slot.list = list;
      el.hidden = false;
      el.idx = r.index;
      el.version = data.version;
      el.disabled = r.index < 0;
      el.className = "block" + (r.index < 0 ? " gap" : r.done ? " finished" : "") + (focus ? " chosen" : "");
      el.title = r.detail;
      el.style.transform = "translate3d(" + (left + (list ? 0 : r.lane * w)) + "px," + top + "px,0)";
      el.style.width = Math.max(1, w - 2) + "px";
      el.style.height = h + "px";
      el.style.setProperty("--tint", palette[r.hue]);
      slot.title.nodeValue = r.title;
      slot.label.nodeValue = r.label;
      slot.badge.nodeValue = r.badge;
    }
    for (let i = 0; i < slots.length; i++) {
      if (slots[i].seen !== frame && slots[i].key) {
        slots[i].el.hidden = true;
        slots[i].key = null;
      }
    }
    if (action) {
      bridge.send({ id: "timeline", data: action });
      action = null;
    }
  }
  receive();
}

export const timelineHTML = `<style>
mardo-item{font:13px var(--mardo-font,system-ui);color:var(--mardo-text)}
.dp{height:100vh;display:flex;flex-direction:column;box-sizing:border-box;padding:12px 8px 0;gap:9px;font-variant-numeric:tabular-nums}
.dp header,.dp footer,.dp nav{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
.dp header{justify-content:space-between}.dp .day{font-size:16px;letter-spacing:-.4px}
.dp button{background:var(--mardo-panel);border:1px solid var(--mardo-border);color:inherit;padding:4px 8px;border-radius:6px;font:inherit;cursor:pointer}
.dp button:hover,.dp button:focus-visible,.dp .chosen{outline:2px solid var(--mardo-accent);outline-offset:-2px}
.dp footer{font-size:11px;color:var(--mardo-muted)}.dp footer strong{font-size:14px;color:var(--mardo-text)}
.dp .free,.dp .conflicts{font-size:11px;background:var(--mardo-panel);padding:4px;border-radius:4px}
.dp .notice{font-size:12px;white-space:pre-wrap;overflow-wrap:anywhere}
.dp .viewport{overflow:auto;flex:1;outline:none;padding-top:3px}
.dp .sheet{position:relative;background:repeating-linear-gradient(to bottom,transparent 0 8px,var(--mardo-border) 8px 9px,transparent 9px 75px);background-position:45px 0;background-size:calc(100% - 45px) 75px;background-repeat:repeat-y}
.dp .agenda{background:none}
.dp .tick,.dp .now,.dp .block{position:absolute;left:0;top:0;contain:layout style paint;will-change:transform}
.dp .tick{font:10px/16px var(--mardo-mono,monospace);color:var(--mardo-muted)}
.dp .now{z-index:2;left:39px;right:0;height:2px;background:var(--mardo-error);pointer-events:none;margin-top:8px}
.dp .block{box-sizing:border-box;text-align:left;overflow:hidden;padding:1px 6px;border:0;border-left:3px solid var(--tint);background:color-mix(in srgb,var(--tint) 14%,var(--mardo-background))}
.dp .block strong,.dp .block small{display:block;text-overflow:ellipsis;white-space:nowrap;overflow:hidden}
.dp .block small{margin-top:2px;color:var(--mardo-muted)}
.dp .block b{float:right;color:var(--mardo-error);font-size:11px}
.dp .gap{border:1px dashed var(--mardo-border);background:var(--mardo-background);color:var(--mardo-muted);cursor:default}
.dp .finished strong{text-decoration:line-through;opacity:.65}
</style><section class="dp">
<header><strong class="day"></strong><button class="mode"></button></header>
<footer><strong class="planned"></strong> planned <strong class="done"></strong> done</footer>
<nav><span class="conflicts"></span><span class="free"></span></nav>
<div class="budget"></div><nav><button name="shift">Shift…</button><button name="cascade">Delay…</button><button name="export">Export .ics</button></nav>
<div role="status" class="notice"></div>
<div class="viewport" tabindex="0" aria-label="Time blocks"><div class="sheet"><div class="now" hidden></div></div></div>
</section><script type="module">(${mountTimeline.toString()})(document.querySelector('mardo-item[item="timeline"]'), mardo)</script>`;
