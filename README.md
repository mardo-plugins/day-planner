# Day Planner

A local Markdown timeline for Mardo Plugin API v1. The plugin runs in the editor for `.md`, `.markdown` and `.mdown` files. It uses only the `edit` permission. There are no packages to install, build steps, network requests or automatic saves.

## Install

If your catalog lists Day Planner, you can install it from Terminal.

```sh
mardo plugin install mardo.day-planner
```

## Plan a day

Install this folder through **Settings → Plugins → Install…**. Open a note such as `2026-12-31.md` and add a schedule.

```markdown
- [ ] 09:00 - 10:30 Deep work #focus
  - Finish the draft
  - Check the figures
- [x] 10:15-10:45 Standup #team
- 11:00 Review PRs
- 12:00 PM - 1:00 PM Lunch
- 2pm - 3:15pm Research #focus
- 23:30-00:30 Deploy #ops
```

The right sidebar appears when the note contains blocks. **Toggle timeline** can also open it on an empty note. Click a block to select its source line, or focus the grid and use the arrow keys and Enter. Hover over a block for its times, categories and sub-notes. The first tag determines the color. **List** is useful for short or simultaneous blocks and is selected automatically on crowded days.

In this example Deep work and Standup overlap for 15 minutes. The PR review lasts one hour. The dashed gap from 13:00 to 14:00 is available for focus.

## Commands

- **Shift selection or remaining blocks…** accepts whole minutes from `-1439` to `+1439`. Select lines for a bounded shift or place the cursor on or before the first block to move the rest of the note. If any start would change dates or a same-day explicit end would pass midnight, the command stops before editing. Existing overnight ranges may move within their start date. A full-day range stays at `00:00–24:00`. The plugin edits timestamp tokens in one undo group. Checkboxes, tags, unrelated text and line endings stay intact. Implicit durations are recalculated from the resulting schedule.
- **Delay a block and resolve overlaps…** moves the first selected or upcoming block by 1–1439 minutes. Each collision moves the following block just enough to fit. A free gap stops the cascade. A completed block in the way cancels the whole edit. Existing overnight blocks can slide within their start date. Both move commands check the resulting dates before editing, including morning blocks near the end of a night window. A moved implicit block gets an explicit clock so it keeps its duration. A Dataview start gets a matching `[endTime:: …]` field. Undo restores the batch.
- **Export text timeline** opens a new buffer with a 30-minute grid, exact times and free gaps. The grid follows **Show completed blocks**. The iCalendar export includes all blocks.
- When the timeline is open on today's note, click the current block's progress in the status bar to select its source. Progress refreshes each minute.
- **Export day as iCalendar…** accepts a date in `YYYY-MM-DD` form. Leave the field blank to use the filename date or, without one, the local day. Use **Save As** on the new untitled buffer and choose a `.ics` filename. The source Markdown remains unchanged.
- **Toggle timeline** hides or restores the sidebar for this editor.

## Settings

| Setting | Default | Effect |
| --- | --- | --- |
| `dayStartHour` | 8 | First hour of the focus window, 0–23 |
| `dayEndHour` | 18 | End hour, 0–24. An end at or before the start crosses midnight |
| `defaultBlockMinutes` | 30 | Length when no later start follows, 1–1440 |
| `minFreeMinutes` | 45 | Shortest gap in minutes shown as free time |
| `showCompleted` | true | Show checked blocks on the timeline |
| `heading` | blank | Limit parsing to a named section such as `## Day planner` through the next heading of equal or higher level |
| `breakMinutes` | 0 | Minutes to reserve from total free time in the focus window. A shortfall appears in the sidebar |

## How the schedule is interpreted

- Begin a list item with a time after any checkbox or leading tags. Bullets, numbered lists, `[x]` and `[X]` are supported. Bare `09:00-10:30 Design`, dotted `- #work 09.00-10.30 Design` and `- [ ] [startTime:: 09:00] [endTime:: 10:30] Design` also work.
- Use `- 09:00 1h30m Design` for an explicit length, or `- [ ] 30m Recap` to start at the prior block's end. The first duration-only checkbox starts at the configured start hour. The clock appears in the source when you move it.
- Use a colon or dot for 24-hour times. A 12-hour time can omit minutes when the hour is exact. Put AM or PM on each 12-hour endpoint. `24:00` is an end time only.
- An explicit end before the start means the next day. The timeline flags overnight ranges longer than 12 hours for review. It skips equal endpoints and malformed ranges, and reports the first issue by line number. Pass an array as the third argument to `parseBlocks` to collect all issues with zero-based line numbers.
- For a night window, morning entries before its end fall on the next date. A late-evening to early-morning sequence also rolls forward. Keep the note in chronological order for inference. A missing end uses the next later start in source order, falling back to the configured length.
- Indented prose and untimed sub-items become event notes. Frontmatter, backtick and tilde fences, and inline code are excluded. The timeline and calendar omit inline HTML comments. Shifting a block preserves them in the note. Source lines are zero-based internally. All edit and selection ranges use UTF-16 with exclusive ends.
- Planned and completed times sum individual blocks. A badge shows minutes that a block overlaps at least one other block. The headline counts conflicting pairs. Touching endpoints do not conflict. Focus gaps exclude all occupied time, including hidden completed blocks.
- `lib/schedule.js` returns union busy time, contested minutes, pairwise minutes, per-block layout and free slots. The default detailed pair list stops at 10,000 entries. Counts and totals include every pair.
- The editor calls `shiftEdits(source, blocks, minutes, { wrap: false })`. For compatibility, callers that omit the fourth argument retain clock wrapping. Both modes reject shifts that would erase a full-day range.

## Calendar format

The [RFC 5545](https://www.rfc-editor.org/rfc/rfc5545.html) serializer uses floating local start and end times, a UTC `DTSTAMP` and stable UIDs derived from the source, date, title and occurrence number. Renaming a note or event changes its identity. Events carry `STATUS:CONFIRMED` and a separate `X-MARDO-COMPLETED` flag. Nested notes become the description and tags become categories. Output uses CRLF, escaped text and 75-octet folding without splitting a UTF-8 character.

## Verification

Run from the directory containing `day-planner/`. Tests use Node.js 22.3+ or Apple's JSC shell and require no installation.

```sh
node day-planner/test/run.mjs
node day-planner/test/edge-cases.test.mjs
node day-planner/test/property.test.mjs
/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc -m day-planner/test/run.mjs
/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc -m day-planner/test/edge-cases.test.mjs
/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc -m day-planner/test/property.test.mjs
```

The property suite generates 512 daily notes. It checks clock edits in both directions, compares every conflict with a pairwise calculation and verifies the UTF-8 byte length of each physical calendar line. Failure labels include the seed.

The edge suite checks the sweep against independent per-minute counts and verifies UTF-8 folding. It times parsing, overlap analysis and iCalendar export on two 15,000-line schedules. One mixes 3,000 blocks with notes and fenced examples. The other has 15,000 blocks. Timings are medians of five measured runs after a warm-up.

From this plugin folder, run `node test/workflow-parity.test.mjs` to exercise the multi-file workflows and `test/critic-torture.test.mjs` on both Node and Apple JavaScriptCore. The runner validates generated markup with `xmllint`. To time only the JSC run, use `/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc --watchdog=5000 -m test/workflow-parity.test.mjs`.
