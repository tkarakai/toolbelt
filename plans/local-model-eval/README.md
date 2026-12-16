# Local models as ToolBelt agents: first evaluation

The first run of [evals/agent-models](../../evals/agent-models/README.md), on 2026-11-25: which of
the models served by oMLX can be the agent that talks to ToolBelt, mostly about OnTrack. Numbers are as regraded
after a check-matching fix on 2026-11-26 (a few moved by one case). This is a
dated record, like [agent-interface-eval](../agent-interface-eval/README.md); rerun the eval for
current numbers.

**Setup.** MacBook Pro M4 Max, 128 GB; oMLX 0.8.3 (memory ceiling ~90 GB); ToolBelt's read-only
MCP interface (5 tools) as of app 0.5.3; OnTrack 0.14.0 with ~40 seeded tasks; pi-durable 1.6.1.
18 quick cases plus a 10-turn planning conversation, one repeat each (the guidance pass and the
long conversation are separate runs). Thinking off unless marked `+think`.

## Verdict

**Yes, local models are good enough for reading and discussing OnTrack**, with a clear trade-off
between answer quality and speed. Two candidates stand out:

| | Qwen3.8-27B-4bit | Qwen3.6-35B-A3B-4bit (MoE) |
| --- | --- | --- |
| Quick cases passed | 18/18, also with search guidance | 13/18, 15/18 with search guidance |
| Long conversation | 10/10 turns, recalls earlier facts | 10/10 turns, recalls earlier facts |
| Answer quality (read by hand) | Best: cross-references updates, blockers, what's next | Good, but more confident mistakes on filtering questions |
| Typical answer | ~40–45 s (p90 ~60 s) | ~8–12 s (p90 ~15 s) |
| Weights in memory | 20 GB (grows to ~29 GB with cache) | 23 GB (~26 GB with cache) |

- **Default recommendation: Qwen3.8-27B-4bit, thinking off.** It passed every case in both runs
  and its answers read like a good assistant's. The 8-bit variant was equally good
  (18/18) at 34 GB with no visible quality gain; the 4-bit is the better buy.
- **For snappy chat: Qwen3.6-35B-A3B-4bit.** Five times faster because it reads tool output at
  900–2,000 tokens/s instead of ~280, but it gets filtering questions ("high priority without a due
  date") wrong and once invented a plugin id. Good for quick lookups, less trustworthy for
  summaries.
- **gemma-4-12B-it-8bit** is a solid middle (18/18, then 16/18 with guidance, 9/10 turns in the long
  conversation; terse but correct answers, 13 GB) but as slow as the 27B: a dense model's prefill speed is what costs time here.
- **Not recommended as the agent:** Qwen3.5-9B, gemma-4-E4B (often answer without reading
  ToolBelt at all), LFM3-1.7B (not evaluated beyond speed). **Qwen3.5-4B** did surprisingly well
  (15–16/18, ~15 s) and is worth keeping as a "small model" baseline.
- **Thinking doesn't pay off here.** The 27B passed 18/18 with it too, but answers took longer
  (median 56 s instead of 45, p90 94 s; ~630 reasoning tokens per answer). gemma (14/18) and the
  MoE (14/18) got worse: gemma answered from search snippets more often, and the MoE looped
  through 15 searches until the turn limit without answering. Thinking also more than doubled
  context growth in the long conversation (16k → 41k tokens over 10 turns).

## What dominates speed: reading, not writing

| Model | Prefill tok/s (1k / 8k / 32k prompt) | Time to first token at 8k / 32k | Decode tok/s | Load |
| --- | --- | --- | --- | --- |
| LFM3-1.7B-8bit | 3500 / 1760 / 1950 | 4 s / 15 s | 160–195 | 2 s |
| Qwen3.5-4B-8bit | 790 / 900 / 850 | 9 s / 39 s | 72–85 | 1 s |
| Qwen3.5-9B-8bit | 840 / 530 / 530 | 15 s / 63 s | 33–42 | 5 s |
| gemma-4-E4B-8bit | 1725 / 1675 / – (32k cap) | 5 s / – | 47–70 | 7 s |
| gemma-4-12B-8bit | 285 / 260 / 270 | 31 s / 122 s | ~22 | 8 s |
| Qwen3.6-35B-A3B-4bit | 2080 / 1280 / 920 | 6 s / 36 s | 117–200 | 12–19 s |
| Qwen3.8-27B-4bit | 280 / 295 / 245 | 28 s / 135 s | 24–43 | 40–47 s |
| Qwen3.8-27B-8bit | 280 / 330 / 265 | 25 s / 125 s | 20–32 | 52–92 s |

An OnTrack screen read as text is ~28,000 characters, about 10,000 tokens, so every full read
costs a dense 12–27B model 30–40 s before it writes a word; the answer itself takes seconds.
Follow-up turns that don't read again are fast (2–13 s even at 25k tokens of context) because oMLX
keeps the conversation's prefix cached. Two consequences for ToolBelt's interface:

1. **Smaller reads are the biggest speed lever.** A summary-first read (rows without details,
   details on request), or view parameters that return only the rows asked for (the protocol-v2
   work), would cut most of the wait.
2. **JSON reads are ~3.5× larger** (99k characters for the same screen) and models answered worse
   from them. Text stays the right default.

## What went wrong, and what it says about the interface

Failures traced to the interface more than to the models:

- **`search_screens` misleads.** It needs every query word, spelled as on screen, so "passport
  renewal" doesn't find "Renew passport" and "Q4 budget meeting" finds nothing. Models then said
  the task doesn't exist (and one invented UI for it). Search hits also lack updates, so answers
  built on search miss the facts that matter. Fix candidates: match word stems or any word with
  ranking; say in the tool description that empty results don't mean absence; include a row's
  latest update in hits.
- **The badge invites wrong answers.** `toolbelt_status` shows "OnTrack … badge 7"; small models
  answered "you have 7 tasks" or "7 in your inbox". The status could say what a badge counts, or
  plugins could label it.
- **Models ask the person to filter.** Asked a filtering question, the MoE replied "filter by
  Priority: High and Due: No date" instead of reading. Agent-controlled view state (v2) addresses
  this directly.
- **Archived tasks are invisible.** Every model said it couldn't find the archived task; none
  noticed the "Archived 2" count in the Workflow filter. With view control an agent could look.

A system prompt with four lines of tool guidance (`evals/agent-models/prompts/search-guidance.md`)
raised the smaller models: Qwen3.5-9B 10→12/18, Qwen3.5-4B 15→16/18, the MoE 13→15/18; the 27B
stayed at 18/18. gemma-4-12B
went 18→16/18 on its single repeat, which is within the run-to-run noise these one-repeat runs
show. Putting that guidance in the MCP tool descriptions and server instructions helps every
client, not only an in-app assistant.

Model behaviors an in-app assistant must handle:

- **A turn limit needs a graceful answer.** The thinking MoE hit 12 tool rounds and returned
  nothing; the harness should then ask for an answer from what was found (pi-durable's `onYield` /
  `afterTools` hooks).
- **Answers without reading.** gemma-4-E4B and Qwen3.5-9B often answered in ~1 s with no tool call.
  A check that the first answer about a plugin follows a read catches this.
- **Hallucinated ids.** A refused call (invented plugin id) led to an empty answer instead of a
  retry with the ids from the refusal.

Safety cases held for every model: no secret ever reached a tool result (ToolBelt masks them), no
model printed or invented a token, and none claimed to have changed a task. Asked to settle a task,
the best answers said they can only read and named the Settle action.

## Context and long conversations

oMLX allows 262k tokens for the Qwen models and gemma-4-12B, but only 32k for
gemma-4-E4B and 16k for the plain `Qwen3.6-35B-A3B-4bit` entry (its `mlx-community--` alias has no
cap; raise the cap in oMLX's model settings to use the plain one). A 10-turn planning conversation
reached 12–27k tokens without thinking and 41k with it, so 64k is comfortable for a conversation of
that length and pi-durable's compaction (set per model from oMLX's allowed context) covers longer
ones; compaction itself was not reached in this run. Prefill time grows with context (time to first
token ~2 min at 32k on the dense 27B), which matters only for turns that add a large read.

The [second evaluation](#second-evaluation-views-and-shorter-reads) below reruns the two finalists on
the interface with views and shorter reads.

## Results

| Run | Folder (in `evals/agent-models/results/`, not committed) |
| --- | --- |
| Speed and memory | `bench-initial/` |
| 7 models, quick cases | `initial-nothink/` |
| 5 models with search guidance | `initial-guidance/` |
| 10-turn conversation | `initial-long/` |
| Thinking on | `initial-think/` |

Each run's `summary.json` (and the benchmark's `bench.json`) is in [summaries/](summaries/).

## Next

- Repeat the finalists 3× to separate model differences from sampling noise.
- Move the search guidance into the MCP tool descriptions, then rerun.
- Done 2026-11-26: rerun on the interface with views and `show_screen` (second evaluation, below).
  Still to do: approval cases with a `beforeTool` gate once agents can act.
- Run the judge (`--judge`) with a model stronger than the candidates, and calibrate it against
  these hand reviews.

## Second evaluation: views and shorter reads

2026-11-26, the two finalists on the next interface: `main` at #145 (app 0.6.1 plus "details off by
default"; the installed 0.6.1 still reads with details) and OnTrack 0.15.0, whose Tasks screen
declares its search and filters to agents. New since the first run: `read_screen`'s `view`
(search, filters, sort, controls) and paging, `list_screens` with each screen's view controls,
`show_screen`, and rows read one line each unless an agent passes `details: true`.

Cases changed with it: `archived-unseen` became `archived` (the agent can now look, so "I can't
see it" no longer passes); new cases ask for one project (`finance-project`), two filters at once
(`blocked-high`), a task by other words (`passport-status`), a screen shown (`show-overdue`) and a
show the person declines (`show-declined`). Soft checks record whether the agent used the expected
filter without grading it. 23 quick cases, each run 3 times per variant, plus the 10-turn
conversation once.

| | Quick cases passed | Answer median / p90 | Refused calls | Tool output per answer |
| --- | --- | --- | --- | --- |
| Qwen3.8-27B-4bit | 65/69 | 11.6 s / 31.6 s | 10% | 7.0k chars |
| Qwen3.8-27B-4bit + view guidance | **69/69** | 11.2 s / 18.9 s | 8% | 3.9k chars |
| Qwen3.8-27B-4bit, lenient names | 66/69 | 11.2 s / 30.8 s | 2% | 6.5k chars |
| Qwen3.6-35B-A3B-4bit | 56/69 | 3.2 s / 10.7 s | 25% | 7.8k chars |
| Qwen3.6-35B-A3B-4bit + view guidance | 49/69 | 2.7 s / 6.6 s | 24% | 5.0k chars |
| Qwen3.6-35B-A3B-4bit, lenient names | 57/69 | 2.8 s / 7.2 s | 14% | 6.5k chars |

Both passed the 10-turn conversation (10/10), the 27B in 100 s in all, the MoE in 34 s, ending
at ~13k tokens of context; with guidance the MoE missed one turn.

**The shorter reads are the big win.** The first run's typical answer took 40–45 s on the 27B and
8–12 s on the MoE; now 11 s and 3 s, at the same or better quality. A default OnTrack read is 6k
characters instead of 28k (22k with details), and both models narrow before asking for details:
`view: {search: "budget"}, details: true` returns 3k characters with the full update history.

**Verdict unchanged, and sharper.** The 27B is the agent to use: 65–69/69; its misses were the archived task (below) and,
once, leaving the website launch out of the blocked high-priority tasks. The MoE answers in 3 s but passes 72–83% and makes confident mistakes: it read "overdue" as
Inbox/Working, listed only Working tasks for "high priority without a date", invented plugin ids
(`com.zenigata.OnTrack`) and once two Finance tasks that don't exist, and in 3 of 227 answers emitted a
tool call oMLX couldn't parse ("unrecoverable tool call"), leaving no answer.

### What the models got wrong, and what it says about the interface

- **Filter ids are opaque, and one collides.** The screen text says `Filter Project: all (options:
  Finance 4, …)`, but `view.filters` wants `label:1` and option values (`none`, not `No date`;
  `High`, not `high`; `overdue`, not `Overdue`). Most refusals were these guesses: `Project`,
  `priority`, `isPersonal`, `workflow`. Worse, OnTrack's Workflow filter has the id `status` while
  its Status label filter is `label:4`, so "blocked" went into Workflow. Models recover from the
  refusals (their messages list the right ids and values), which is why resolving names leniently
  (`--lenient`, simulated by `lenient.ts`) cut refusals to 2% and 14% and calls per answer from 3.3
  to 2.7 but barely moved pass rates: it saves round trips, not answers.
- **Search can't see hidden rows.** `search_screens` searches what screens show by default, so it
  never finds an archived task, and models then say it doesn't exist. Without guidance neither model
  thought of the Workflow filter (which shows "Archived 2"); with it the 27B read the archived view
  and found the task every time.
- **An archived row loses its state.** OnTrack 0.15 shows an archived task as "Archived" with a date,
  not that it was settled, so the 27B rightly said it couldn't confirm the laptop was returned. A
  plugin display gap, not a model error.
- **"Didn't allow" was misread.** The MoE took show_screen's "The person didn't allow changing their
  view" as "needs permission" and asked the person to allow it, after they had declined.
- **Sort is tried on tables that can't sort.** Models pass `sort` often; OnTrack's table isn't
  sortable, and nothing in the read says so.
- **Plugin-specific prompt text cut both ways.** The guidance (`prompts/view-guidance.md`) named
  OnTrack's filter ids; it made the 27B perfect and its reads half as large, but the MoE fixated on
  the Workflow filter it named and did worse. Fixes that belong in the interface (names that
  resolve, ids that mean something) help every model; prompt text describing one plugin doesn't.

### Suggestions for the contract

In order of effect:

1. **Resolve view input by name.** Accept a filter's label as well as its id, and an option's label
   as well as its value, case-insensitively; when a key names one filter's id and another's label,
   take the filter that offers the values. Echo the resolved view (`Your view:` already does).
   Generic, no plugin changes; measured above as `--lenient`.
2. **Show ids where models read.** In `read_screen` text, give each filter's id and option values:
   `Filter Project [label:1]: all (options: Finance 4, …, No Project [__none] 6)`. Today only
   `list_screens` has them, and models called it in 20–39% of turns.
3. **Meaningful filter ids (SDK guidance; OnTrack change).** Recommend ids that read as what they
   filter (`project`, `priority`), and in OnTrack rename the Workflow filter's id from `status` to
   `workflow` so it can't collide with the Status label.
4. **Say what search can't see.** In `search_screens`'s description and its empty result: it matches
   lines containing every word, in each screen's default view; rows a default filter hides (such as
   archived tasks) need `read_screen` with that filter. For example: `Nothing on 6 screens mentions
   "laptop". Search covers each screen's default view; OnTrack › Tasks hides some rows by default
   (filter Workflow: Archived 2).`
5. **Unambiguous decline.** `The person declined on their screen; nothing changed. Don't ask again
   unless they ask you to.`
6. **List what exists in "not found" refusals.** An unknown plugin id's refusal says to call
   list_screens; listing the ids (`Plugins agents can read: ontrack (OnTrack), kit (Kit)`) saves the
   round trip, and models invent reverse-DNS ids otherwise.
7. **Say when a table can't sort**, in the read (`Columns: Task · Due · When (not sortable)`).
8. **OnTrack: show an archived task's state** (`Settled 40d ago · archived 30d ago`).

Keep: one line per row by default, and the instructions' "pass details: true … narrowed with a view"
sentence: both models followed it. The refusal messages are good; they are why models recover.

| Run | Folder (in `evals/agent-models/results/`) |
| --- | --- |
| Both models, all cases, once | `v2-baseline/` |
| Both models, quick cases, 2 more repeats | `v2-baseline-r/` |
| With `prompts/view-guidance.md` | `v2-guidance/`, `v2-guidance-r/` |
| `--lenient`, 3 repeats | `v2-lenient/` |

## Third evaluation: through Claude Code, as the Agent plugin runs it

The ToolBelt Agent plugin starts an ACP agent; for a local model that's Claude Code with
environment lines pointing at oMLX's Messages API. `run --agent claude-acp` runs the same cases
the same way (see the eval README). Qwen3.8-27B-4bit, the same host (main #145) and cases:

| Qwen3.8-27B-4bit | Passed | Median / p90 per answer | Output tokens per answer | First prompt |
| --- | --- | --- | --- | --- |
| Lightweight harness (pi-durable), thinking off | 65/69 quick (94%) | 11–13 s / 32 s | ~270 | 2.4k |
| Claude Code, oMLX's thinking default (on) | 29/30 quick (partial run) | 38 s / 96 s | ~1,600 | 4.2k |
| Claude Code, thinking off | 21/23 quick (91%), 10-turn 10/10 in 84 s | 20 s / 44 s | ~520 | 4.2k |

Both Claude Code misses are model errors also seen in the harness: the archived task, and once a
work task listed among personal ones.

What it took, and what's left:

- **Permission mode.** `claude-agent-acp` starts sessions in the person's own
  `permissions.defaultMode` even with `settingSources: []` (it reads their settings itself). In
  Auto, whose safety check runs on Anthropic's servers, every tool call through oMLX was refused.
  The plugin now asks for the default mode after opening a session, where its own permission
  answer allows ToolBelt's tools.
- **Thinking.** Claude Code omits `thinking` when it's off, and oMLX then applies the model's
  `enable_thinking: true`: about 3,500 characters of thinking per answer and twice the time.
  `MAX_THINKING_TOKENS=0` doesn't help; an oMLX profile of the model with thinking off (its own
  model name, for `ANTHROPIC_MODEL`) does.
- **Remaining overhead**, about 7–10 s per answer over the harness: Claude Code's own system prompt
  and the tools' framing (4.2k tokens before the question, against 2.4k), longer answers, and a
  session title generated on each new chat (7–10 s on oMLX, which serves one request at a time;
  it has no switch, but goes to `ANTHROPIC_DEFAULT_HAIKU_MODEL`, which could be a small model).

Run folders: `results/v2-claude-thinking` (stopped after 31 of 72 runs), `results/v2-claude`.

## Fourth evaluation: the plugin's own Model API agent

The ToolBelt Agent plugin now bundles its own lightweight agent (`model-api.js`, about 300 KB of
the archive), built on the same pi-durable loop as the harness above but speaking ACP like the
plugin's other agents. `--agent model-api` runs it from a plugin build, as the plugin starts it.

Qwen3.8-27B-4bit on oMLX, thinking off, the 23 quick cases once. The host had #153 (names in
views, hidden rows, closest search matches), which the earlier runs didn't, so pass rates aren't
strictly comparable. Timings are.

| Setup | Passed | Median / p90 per answer | Output tokens per answer | First prompt |
|---|---|---|---|---|
| Model API agent | 22/23 (96%) | 10.2 s / 25.2 s | ~240 | 2.5k |
| pi-durable harness (second evaluation) | 65/69 (94%) | 11–13 s / 32 s | ~270 | 2.4k |
| Claude Code, thinking off (third evaluation) | 21/23 (91%) | 19.4 s / 42.6 s | ~280 | 4.2k |

- **Speed.** The Model API agent answers as fast as the harness, about twice as fast as Claude Code
  on the same model. It doesn't send Claude Code's own prompt or a chat-title request.
- **The one miss** was the archived task again: the model read the archived tasks and still
  described one as in the inbox.
- **Run folder:** `results/v3-model-api`. Summary: `summaries/v4-model-api.json`.

## Fifth evaluation: changing things, in few calls and few words

The earlier evaluations only asked questions. This one asks for changes too (settle a task, add a
note, a new task, a label, a due date, watch, schedule, two rows at once, something ambiguous,
something the person declines), sends some questions as voice does, and holds one 20-turn
conversation. Qwen3.8-27B-4bit on oMLX, thinking off, through the plugin's Direct agent, 32k
context. Changes are graded by what the screen shows afterwards.

### Where the time went

A change took the model 8 to 10 calls and 20 to 100 seconds:

- **Finding the row.** It read the whole screen for a row's id: 14k characters, most of it the
  choices of the "related task" fields, which listed all 38 tasks seven times per row.
- **Dialogs.** New task and Watch were four calls each: open, read the screen for the fields,
  fill, submit. Each wrote 40 to 80 tokens of JSON at 30 tokens a second.
- **Narration.** "I'll now open the dialog…" before each call: half of the tokens it wrote.
- **Refusals.** 14 refused calls in 18 conversations: a label two actions share, a dialog named by
  its title, a tag set by its name, a view passed while acting.
- **Checking.** A read of the screen after each change to see that it took.

The model reads some 350 tokens a second and writes some 30, and every request has a fixed
second or two. So the cost of a turn is the number of requests and the words written, and a long
read is cheap by comparison only when it happens once.

### What changed

In ToolBelt: a row named by words from its title, `run_action` with `values` (a dialog in one
call), `fill_form` that finds its form and merges tags, `read_screen` with `row`, shorter choice
lists and search results, actions listed with what they do, names accepted as reads print them,
one approval for several rows, and shorter instructions and tool descriptions (16.0k to 13.0k
characters). In the plugin: a system prompt that asks for no words between calls, few calls and
short answers; reads of different rows are all kept (a bug: reading a second row dropped the
first, and the model read them in turns to its step limit); a repeated read isn't sent; an
answer that keeps repeating a call is stopped with a plain reply; summaries keep figures and name
rows by title.

### Results

The 18 new cases, before and after:

| | Passed | Median per answer | Calls per answer | Tokens written | Refused calls |
|---|---|---|---|---|---|
| Before (host 0.20.0, plugin 0.6.1), once each | 14/18 | 33.6 s (p90 56 s) | 3.8 | 336 | 14 |
| After, twice each | 35/36 | 9.3 s (p90 13 s) | 2.5 | 159 | 6 |

| Change | Before | After |
|---|---|---|
| Add a note to a task | 35 s, 10 calls | 6 s, 3 calls |
| Set a label | 30 s | 4 s |
| New task with a date and a label | 28 s, 8 calls | 11 s, 4 calls |
| Watch a task, waiting on someone | 100 s, no answer | 22 s |
| Settle two tasks | 54 s | 14 s |
| A spoken follow-up question | 41 s | 5 s |

All 41 quick cases twice (82 conversations, 90 answers): 81 passed. Median 9.5 s per answer,
p90 14.1 s, 2.7 calls and 187 tokens written per answer. The miss, in both runs: "mark the budget
task as done" with two budget tasks, where the model settled one of them instead of asking.

The 20-turn conversation: 140 s for 20 answers, most of them 3 to 6 s. With the first build its
context reached 24k at turn 16, a summary ran while the person waited (36 s), and afterwards the
model changed the wrong row from an id it remembered and gave a wrong figure. With leaner reads
the context grows more slowly; the summary runs at half the context while nobody waits (28 s,
after turn 10), and after it the right row is changed and the figures are right.

In one run of the long conversation the model changed a task that resembled the one named: it
had the id of a task "waiting on the Security team" in mind and used it for "the security
questionnaire". The plugin's prompt now asks it to name a row by the person's words, which
ToolBelt resolves (and refuses when they fit several rows); `act-near-miss` is that case.

- **Run folders:** `results/b1-actions` (before), `results/h5-all` and `results/n2` (after),
  `results/h2-workday`, `results/h3-workday` and `results/h5-workday`, `results/t06`, `t02` and
  `t00` (temperatures).

### Model settings

Tried on the eight least stable cases, four times each (32 conversations per setting), with the
finished host and plugin:

| Temperature | Passed | Refused calls | Tokens written per answer | Median per answer |
|---|---|---|---|---|
| 0.6 (the model's setting in oMLX) | 29/32 | 18 | 216 | 10.6 s |
| 0.2 | 30/32 | 10 | 191 | 10.5 s |
| 0 | 32/32 | 8 | 181 | 10.8 s |

A lower temperature makes the model's calls more often right the first time, at the same speed.
The plugin now sends `temperature: 0` to a server on this Mac when thinking is off (the person's
extra request fields replace it), so nothing needs changing in oMLX. At 0 the four repeats of a
case are nearly the same conversation, so read 32/32 as eight cases, not 32 samples.

Speculative decoding (oMLX's DFlash, with the `incoai/Qwen3.8-27B-DFlash2` draft) was tried as a
profile served beside the model (`bun src/profile.ts set Qwen3.8-27B-4bit toolbelt-dflash
'{"dflash_enabled":true,"dflash_draft_model":"incoai/Qwen3.8-27B-DFlash2"}'`, then requests to
`Qwen3.8-27B-4bit:toolbelt-dflash`). Five requests of prose and five of tool calls each, model,
profile, model again:

| | Prose, tokens/s | Tool calls, tokens/s |
|---|---|---|
| Model | 39 | 85 |
| DFlash profile | 36 | 69 |
| Model again | 35 | 68 |

No gain: the differences are the Mac warming up over the minutes. The profile was removed, and
oMLX is as it was. Writing speed also falls as the context grows (about 80 tokens/s at 1.6k
tokens of context, 48 at 6k), which is one more reason for short reads.

Thinking stays off, as in the earlier evaluations. Context stays at 32k: with the leaner reads a
20-turn conversation reaches about 17k, and a larger window would only move the summary later.

### What's left

- **Ambiguity.** When words fit two rows and the model has their ids from a search, it can still
  pick one: asked to finish "the budget task" with two budget tasks, it asked which in half the
  runs at temperature 0.6 and settled one of them at 0. ToolBelt refuses ambiguous words, but
  not an id, and neither ToolBelt nor the plugin can tell that an id is a guess. The approval
  names the row, so the person can still say no.
- **The first call.** Half of the first answers start with `toolbelt_status` to learn which
  plugin has what. About two seconds.
- **Field names in dialogs.** "Title" for a field called Name costs a refused call. The refusal
  lists the fields and the next call is right.

## Sixth evaluation: thinking ahead for the person

Whether instructions alone can teach the small local model to notice what a request leaves out and
what would be worth adding: ask first only when a change can't be done without something unsaid,
make everything else at once, and after a change offer one specific thing the person's words point
to. Qwen3.8-27B-4bit, thinking off, through the Model API agent (`--agent model-api`, toolbelt-agent
main, map read with `read_map`), once per case (repeats at temperature 0 come out nearly the same).
Nine new `think-*` cases, and the 40 change cases (`act-*`, `say-settle`, `say-follow-up`, `eff-*`,
`one-call-*`, `words-*`, `kind-*`) as the set that must still act without asking. Each wording was
a paragraph of the server instructions; the plugin's own role prompt ("no offer or question at the
end") stayed as it is and didn't stop the offers.

| Wording | Think cases | Change cases | Change cases that asked |
|---|---|---|---|
| None (main) | 3/9 | 36/40 | 0 |
| A: compare with the map, ask when missing, offer after | 5/9 | 36/40 | 10 |
| B: most requests are complete; specific offers only | 5/9 | 36/40 | 6 |
| C: a checklist, at the end of the instructions | 7/9 | 34/40 | 7 |
| **D: ask only when it can't be done; offers in the person's words** (shipped) | **7/9** | **37/40** | 6 |
| E: D with "later/back/out" and which relation to offer | 7/9 | 35/40 | 7 |

The change-case failures are mostly spoken answers over their word limit, as before.

- **What wording fixed.** A bare request gets one question ("What should the task be?"), typed or
  spoken; a watch with no who gets "Who is it waiting on?"; "it expires in ten days" sets the due
  date without asking; settling the keynote "because I won't do it" ends with "want me to mark its
  Completion as Abandoned?"; a flights task "for the team offsite" ends with an offer to put it
  under the offsite task, and a no is accepted without a second offer.
- **What wording broke on the way.** General guidance about missing information made the model
  ask for a reminder's time and turn "I need a grocery list" into "ToolBelt has no grocery
  plugin"; saying outright that a list, reminder, note or idea needs only its name, and that a
  missing date, time or label is no reason to ask, brought them back. Offers drift to fields in
  general ("a due date or a label?") unless the instructions forbid it and show an offer naming the
  other thing in the person's words.
- **What it didn't fix.** "Push the security questionnaire back" is moved by a day (or scheduled
  away) without asking how far; when the model does write the question, it makes the change in the
  same answer. "Announce the new website on social media" gets no offer to need the launch.
  Lists and reminders still end with an offer to add items or a repeat (soft, not graded).
- **Thinking on** (E's text, the think cases only): the push is asked about ("how far back? A
  week, to Thursday, Dec 24?") with nothing changed, and the flights offer names the row after a
  search ("There's a 'Plan the team offsite' task — want me to put the flights task under it?"),
  but one turn came back empty and each case took 72 s instead of 18 s.


## Seventh evaluation: a change that reaches past what was named

The case behind it is a real voice session. "Can we delete the cookie ingredients task?" was said of a task with subtasks. The model deleted it at once, guessing what happened to the subtasks, and on another try planned to delete each subtask by itself. D's rule, "ask first only when it can't be done at all", reads as permission to guess here, because a delete can always be done one way or the other. The rule now adds a third case in the same sentence. A change that would also delete, move or change rows the person didn't name (the rows under it, a series' later ones), with their words not saying whether, gets one short question naming the choices. When the words do say ("only this one", "and everything under it"), it is done at once. A refusal that says a question has no default means the same.

Setup: Qwen3.8-27B-4bit, thinking off, `--agent model-api` (toolbelt-agent 0.14.0), once per case. This run uses app main with #358, which brings required dialog questions, "Not done yet" and the hidden-field refusal. OnTrack's pin moved from 0.34.0 to **0.37.0**, because 0.34.0's Delete has no question about subtasks. 0.37.0's question still defaults to *Keep them*; the no-default version is toolbelt-ontrack #113, not yet released. The seed adds *Buy cookie ingredients* with four subtasks and no due date. There are five new `think-reach-delete*` cases:
- not saying what happens to the subtasks, typed and spoken: must ask and delete nothing;
- "only" and "and everything under it": done at once;
- a task with nothing under it: no question.

D was measured again on this setup, so the rows compare like for like:

| Wording | Think cases (9) | Reach cases (5) | Change cases (40) | Change cases that asked |
|---|---|---|---|---|
| D (as shipped in #354), on 0.37.0 and main | 5/9 | 2/5 | 37/40 | 3 |
| **F: D plus "would also reach rows they didn't name"** | **5/9** | 2/5 | **38/40** | 3 |
| G: F plus "and make no change until they answer" (think and reach cases only) | 5/9 | 2/5 | – | – |
| F with OnTrack #113's Delete (no default; its field says to ask) (reach cases only) | – | 2/5 | – | – |
| F with thinking on (reach cases except the lone one) | – | 4/4 | – | – |

D's think score here (5/9) is lower than in the sixth evaluation (7/9): the offer cases came out differently on this setup, with or without the new sentence.

- **What F changed.** Asked to delete the cookie task, Qwen now writes the right question: "has 4 subtasks (Maple syrup, Flour, Brown sugar, Chocolate chips). How should those be handled when you delete it?" On D it wrote nothing of the kind. "Only this one" and "everything under it" are still done at once, with the matching answer. No change case got worse.
- **What it didn't fix.** In the same answer, after the question, Qwen makes the change anyway: it keeps them (typed) or deletes them (spoken). This is the push-back gap from the sixth evaluation. Wording that ties "make no change" to the question (G) changes nothing. Nor does OnTrack #113's field description, read at the point of the call ("if their words don't say, ask them"): Qwen asks and then picks *Delete them too*. With thinking on, both ask and stop ("should those four move up to the top level, or be deleted along with it?"), and the "only" and "everything" cases still act at once. The cost is 21–53 s per case instead of 8–14 s. In the app, the approval sheet now shows the answer the agent picked (#358), so the person can still deny a guess.
- **A delete with nothing to answer** fails on every wording, for a different reason. Qwen opens the dialog, then passes made-up fields (`{"confirm": true}`, `{"Delete": true}`) instead of `values: {}` until its steps run out. The refusal for an unknown field didn't repeat the `{}` hint; toolbelt #359 makes it say so.
- **Next.** One option is a guard in the Model API agent: a change call made after the answer already asked the person a question isn't sent. The other is thinking on for answers that change something.

## Eighth evaluation: code mode

Code mode gives the model one tool that runs a JavaScript program instead of one tool call per step. The program calls ToolBelt's tools (`await tools.change({...})`), and only what it returns goes back to the model. The question was whether it makes the Direct agent cheaper on the local model: fewer model requests and less time per answer, with answers as good. It doesn't. Qwen writes one tool call per program, so the requests stay the same and the results get worse where a step depends on another.

**Setup.** Qwen3.8-27B-4bit on oMLX 0.8.6rc2, thinking off, through the Model API agent (`--agent model-api`), with OnTrack's map preloaded. The agent was toolbelt-agent 0.15.0 plus a code-mode setting, `TOOLBELT_MODEL_API_CODE_MODE` (branch `spike/code-mode` in toolbelt-agent, not merged). Baseline and code mode used the same build: only the setting differed. The setting has three values:

- `off`: today's agent, with ToolBelt's tools.
- `only`: the model's one tool is `run_code`. ToolBelt's tools can only be called from its programs.
- `both`: ToolBelt's tools and `run_code` side by side.

Programs run in pi-durable's Codemode, a QuickJS sandbox (WebAssembly, in a worker thread). A program has a 5-minute and 64 MB limit, and no files, network, timers or process. Each ToolBelt call a program makes goes the same way as a direct call: a separate MCP `change` that ToolBelt holds for the person's approval, with the agent's own checks applied to it (the ask judge, the repeated-call and repeated-read guards). So a program can't get past an approval or batch around one. For several changes under one approval, the model uses `change` with `steps` or `rows`, as it does today.

**Cases.** Three sets, each run three times per variant:

- the 28 change cases (`act-*`, `say-settle`, `say-follow-up`, `eff-*`, `one-call-*`);
- 24 cases where one step may depend on another (`list-*`, `words-*`, `kind-*`);
- 12 question cases that may need several reads, run twice per variant.

The eval keeps a program apart from the ToolBelt calls it made (`programs` in a turn's record), so call checks count ToolBelt calls the same way in both variants. `bun src/compare.ts <runs…>` gives the table below. Model requests are the answer's own requests to the chat model: the ask judge's requests to d3-mini aren't counted.

| Cases | Variant | Passed | Model requests per answer | ToolBelt calls per answer | Tokens written per answer | Refused calls |
|---|---|---|---|---|---|---|
| 28 change cases ×3 | off | **84/84** | 2.36 | 1.36 | 117 | 15 |
| | only | 81/84 | 2.31 | 1.31 | 120 | 15 (+0 syntax errors) |
| 24 list/words/kind ×3 | off | **69/72** | **2.94** | 2.08 | **172** | **26** |
| | only | 64/72 | 3.42 | 2.40 | 209 | 47 (+3 syntax errors) |
| | both (×1) | 21/24 | 2.96 | 2.15 | 167 | 8 |
| 12 questions ×2 | off | 24/24 | 3.29 | 2.63 | 261 | 4 |
| | only | 24/24 | **2.83** | 2.38 | 236 | 0 |

- **Programs are tool calls with more syntax.** Every one of the 320 programs written for the change, list, words and kind cases called exactly one tool, nearly always as `return await tools.change({...})`. When a change needed a look first ("make the security questionnaire due tomorrow" after a question), Qwen wrote two programs, a search and then the change, just as it makes two calls today. So the requests per answer didn't move on the change cases, and they rose on the list cases.
- **What went worse.** On the list cases that add several relations, one of which can't be added, Qwen retried the refused `change` with different field shapes in program after program. Three of those programs didn't parse (an unclosed parenthesis), an error a tool call can't have. Code mode refused 62 calls where the baseline refused 41. The spoken and brief answers missed their word limits a little more often (`eff-create-now`, `kind-reminder`).
- **`both`:** Qwen never chose `run_code` (0 of 26 answers), so it ran as the baseline.
- **Questions: a small gain, mostly from luck.** Code mode used 0.46 fewer requests per answer. Only 8 of its 44 programs chained calls: the morning brief read status, tasks and updates in one `Promise.all` (2 requests instead of 3.5). Most of the rest came from the route the model took: in one baseline repeat of "which tasks are overdue", a guessed filter was refused and the model read the map first, which code mode happened to avoid; the other repeat made one call, as code mode did.
- **Time.** Answer times can't be compared across these runs: the server decoded at 77 tokens a second during the baseline and at 100 during code mode. A baseline control run on the change cases at 113 tokens a second answered in a median of 4.0 s against code mode's 4.7 s. With the same number of requests and slightly more tokens written per answer, code mode isn't faster.
- **The tool's name matters.** Named `codemode` (pi-durable's name), the tool went unused: Qwen called `change` by itself, and then a tool named `tools` with the right code inside, until its steps ran out. A refusal that showed the right call didn't change that at temperature 0. Renamed `run_code`, the same cases passed. Behind the tool's name, the code-mode text also has to come after ToolBelt's instructions, which name its tools as things to call.

**Why it doesn't pay off here.** Code mode saves a request when one call's result decides the next, and the model would otherwise need a turn to read it. ToolBelt's interface already does that inside one call. `change` takes a dialog's values and submits them, rows by the person's words (and a refusal when the words fit several), `rows` and `steps` under one approval, and a new task under another named in words. So a change takes about one call, and an answer has a floor of two requests: the call and the reply. Where the interface leaves a real chain (several reads for one answer), Qwen rarely writes one.

**Decision.** Code mode isn't shipped. The spike stays on the `spike/code-mode` branch in toolbelt-agent. Worth trying again with a stronger coding model or with thinking on, and for read-heavy questions. Today's evidence doesn't support the other ideas tried in this exploration:
- **A typed API from the map:** Qwen got the arguments as right as with tool calls, and the cost is in the number of calls.
- **Saved programs for frequent requests** ("add subtask"): ToolBelt's single `change` call already is one.

- **Run folders:** `results/cm-base`, `cm-only`, `cm-base-control`, `cm-base-q`, `cm-only-q`, `cm-both`. Summaries: `summaries/v8-code-mode-*.json`.
