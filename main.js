import { clip } from "./lib/markdown.js";
import { parseBlocks } from "./lib/parser.js";
import { applyEdits, batchEdits, selectedBlocks, shiftEdits, cascadeEdits, textTimeline } from "./lib/schedule.js";
import { exportICS, localDate, validDate } from "./lib/ics.js";
import { timelineData, timelineHTML, nowMinute } from "./lib/view.js";

export function noteDay(path) {
  const match = (path || "").split("/").pop().match(/(?:^|\D)(\d{4}-\d{2}-\d{2})(?:\D|$)/);
  return match && validDate(match[1]) ? match[1] : localDate();
}

export function onLoad({ mardo, doc, settings }) {
  let cache = null, visible = null, prompt = null, notice = "";
  let scene = [], dirty = true, serial = 0, target = null, focused = false;
  const info = () => mardo.editorInfo({ editor: doc.id });

  function read(force = false) {
    const current = info();
    if (!current || current.capped) { prompt = cache = null; return null; }
    const day = noteDay(current.path);
    if (force || !cache || cache.version !== doc.version || cache.day !== day) {
      const version = doc.version;
      const source = doc.readText({ all: true });
      const issues = [];
      const blocks = parseBlocks(source, settings, issues);
      const warning = issues.length ? "Line " + (issues[0].line + 1) + " · " + issues[0].message +
        (issues.length > 1 ? " (+" + (issues.length - 1) + " more)" : "") : "";
      cache = { version, day, blocks, warning, data: timelineData(blocks, settings, day, version) };
    }
    return current;
  }

  function publish(current, message = "") {
    scene = [];
    dirty = true;
    target = current && current.window;
    focused = !!current?.focused;
    notice = message;
    if (!target || !cache) return;
    if ((visible ?? (cache.blocks.length > 0 || !!cache.warning)) || notice || prompt) {
      scene.push({ id: "timeline", kind: "html", at: { window: target, place: "right" },
        html: timelineHTML, data: { ...cache.data, notice: notice || cache.warning, now: nowMinute(cache.day) } });
      const time = Date.now();
      scene.push({ id: "minute", kind: "alarm", at: { scope: "session" },
        time: time + 60000 - time % 60000 });
    }
    const now = nowMinute(cache.day);
    const running = cache.blocks.find(b=>!b.completed && b.start<=now && now<b.end);
    if (focused && running && scene.length) scene.push({id:"current",kind:"text",at:{window:target,place:"bottom-right"},
      text: Math.floor(100*(now-running.start)/(running.end-running.start))+"% · "+clip(running.title,65)+" · "+(running.end-now)+"m left",
      click:{version:cache.version,index:cache.blocks.indexOf(running)}});
    if (prompt && prompt.window === target) {
      scene.push({ id: prompt.id, kind: "picker", at: { window: target },
        mode: "prompt", placeholder: prompt.placeholder });
    }
  }

  function start(command) {
    const current = read();
    if (!current) return publish(null);
    prompt = null;
    if (command === "toggle") {
      visible = !scene.some(i => i.id === "timeline");
      return publish(current);
    }
    if (command === "schedule") {
      publish(current);
      return output(textTimeline(cache.data),current.window);
    }
    if (!["shift","export","cascade"].includes(command)) return;
    if (!cache.blocks.length) return publish(current, "Add a time block first.");
    const range = [...doc.selection()].sort((a,b)=>a-b);
    const count = selectedBlocks(cache.blocks, range).length;
    if (command !== "export" && !count) return publish(current, "Select a block or place the cursor before one.");
    prompt = { id: command + "-" + (++serial), window: current.window, path: current.path, focused: current.focused, command, range, version: cache.version,
      placeholder: command === "cascade" ? "Delay this block in minutes, e.g. 15" : command === "shift" ? "Shift " + count + " blocks in minutes, e.g. +15 or -30"
        : "YYYY-MM-DD · leave blank for " + cache.day };
    publish(current);
  }

  async function output(text,window) {
    const editor = await mardo.openUntitled({window});
    const out = editor && mardo.editor({editor});
    if (!out || out.length!==0 || !out.edit({range:[0,0],text})) publish(read(),"Could not open schedule.");
  }

  async function pick({ id, window, query, cancelled }) {
    const p = prompt;
    if (!p || id !== p.id || p.window !== window) return;
    prompt = null;
    const current = read();
    if (cancelled || !current || current.window !== window) return publish(current);
    if (p.version !== doc.version || p.path !== current.path || (p.focused && !current.focused)) return publish(current, "The note changed. Run the command again.");
    const value = (query || "").trim();
    try {
      if (p.command === "shift" || p.command === "cascade") {
        if (!/^[+-]?\d+$/.test(value)) throw new Error("Use signed minutes, e.g. +15 or -30.");
        const selected = selectedBlocks(cache.blocks, p.range);
        const source=doc.readText({all:true});
        const edits = p.command === "cascade" ? cascadeEdits(source,cache.blocks,p.range,Number(value),false) :
          shiftEdits(source, selected, Number(value), { wrap: false, batch: false });
        // A clock can cross the night-window cutoff without crossing 00:00.
        // Verify the inferred dates of all rows before committing one undo group.
        if (edits.length) {
          const after = parseBlocks(applyEdits(source, edits), settings);
          if (after.length !== cache.blocks.length || cache.blocks.some((b,i) =>
            b.line !== after[i].line || Math.floor(b.start/1440) !== Math.floor(after[i].start/1440)))
            throw Error("That move changes a block's date. Check the night window and block order.");
        }
        const mapped=p.range.map(pos=>{
          let delta=0;
          for(const {range:[a,b],text} of edits){
            if (pos<=a) break;
            if (pos<b) return a+delta+Math.min(text.length,pos-a);
            delta+=text.length-(b-a);
          }
          return pos+delta;
        });
        if (edits.length && !doc.edit({ edits:batchEdits(source,edits) })) return publish(current, "Switch to Edit mode to move blocks.");
        if (edits.length && doc.select) doc.select({range:mapped,align:"nearest"});
        publish(read());
      } else {
        const day = value || cache.day;
        const text = exportICS(cache.blocks, day, { source: current.path || doc.id });
        publish(current);
        const editor = await mardo.openUntitled({ window });
        const out = editor && mardo.editor({ editor });
        if (!out || out.length !== 0 || !out.edit({ range: [0, 0], text })) {
          throw new Error("Could not create an empty calendar buffer.");
        }
        if (serial === Number(id.split("-")[1])) publish(read(), "Save the new buffer as " + day + ".ics");
      }
    } catch (error) {
      publish(read(), error.message || "Could not complete command.");
    }
  }

  return {
    on: {
      ready() { publish(read()); },
      pause() { if (!cache || cache.version !== doc.version || info()?.capped) publish(read()); },
      editorChanged({ editor }) {
        if (editor !== doc.id) return;
        const current = info();
        if (!current || current.capped || !!current.focused !== focused || current.window !== target || (cache && cache.day !== noteDay(current.path))) {
          prompt = null;
          publish(read());
        }
      },
      settings() { prompt=null; publish(read(true)); },
      command({ command, editor }) { if (editor === doc.id) return start(command); },
      pick,
      click({id,data}) {
        if (id!=="current" || info()?.capped || !info()?.focused || data?.version!==doc.version) return;
        const b=cache?.blocks[data.index];
        if (b) doc.select({range:[...b.range],align:"center"});
      },
      alarm({ id }) { if (id === "minute") publish(read(), notice); },
      message({ id, window, data }) {
        if (id !== "timeline" || window !== target || !data || !cache) return;
        if (info()?.capped) return publish(read());
        if (data.version !== doc.version) return publish(read(), "Schedule updated. Choose the block again.");
        if (data.op === "jump") {
          const b = Number.isInteger(data.index) && cache.blocks[data.index];
          if (b) doc.select({ range: [...b.range], align: "center" });
        } else if (["shift","export","cascade"].includes(data.op)) start(data.op);
      }
    },
    onUnload() { serial++; prompt=cache=null; scene=[]; dirty=true; },
    onRender() {
      if (!dirty) return false;
      dirty = false;
      return scene;
    }
  };
}
