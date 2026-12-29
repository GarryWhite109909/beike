---
name: stage-design
title: "课堂设计"
metadata:
  role: supplemental
description: The baseline method for building ONE stage — a single classroom — with this runtime. Covers how the plan is settled in conversation, the order the generation tools are called in, how the classroom roster is written, when narration has to be re-synthesized, and what must be true before a stage is called done. Only for explicitly requested classrooms. Never apply to a standalone model, file, research task, lesson plan or ordinary deck.
---

# Building one stage

Use this workflow only for an explicitly requested classroom. A stage can hold pages without a roster. This
is how a stage is built here, whatever its subject.

A topic skill (`deep-interactive`, `vocational`, `lecture-style`,
`workshop-style`, …) may shape what the stage contains — its structure, its
page types, how scenes are named — and where one is active its instructions win
on those questions. Choose at most ONE primary topic or style skill for a stage:
if several could apply, follow the one that best matches the requested teaching
mode, and let any other skill supply only a local technique. Never follow two
conflicting page-mix or narration recipes at once. The sequence below is not one
of those questions: it is the same under every topic skill. Read this one first,
then the topic skill.

The build sequence applies to a new stage. A stage with persisted pages is
edited under `pro-editing`. Apply the teaching and quality criteria below to
the requested scope without rebuilding an existing deck.

## Design the teaching before the pages

Once the user has requested a classroom, a topic is enough to begin planning. Determine who will view the output
and what they need to learn before choosing the content or a visual theme.
Teaching slides address students. A teacher's lesson plan, a staff-training
presentation and an institutional report have different audiences and content.
Do not infer a teacher-facing deliverable just because a teacher requested it.
If the requested output is only a lesson plan, use the matching planning skill
without creating a classroom. Answer a workflow question in conversation.

Use the request, conversation and supplied materials to establish the subject,
school stage/year or university cohort, prior knowledge, lesson duration,
learning purpose and constraints. Ask one compact question only when a missing
detail would materially change the lesson, usually the audience or duration.
Otherwise make a reasonable working assumption and state it briefly. Do not
ask the user to invent the topic branches, find images or write the outline.
An instruction to arrange everything authorizes routine planning decisions.
With that authorization, or an already supplied usable outline, proceed
without a separate approval of your proposed page list.

Read [the teaching workflow reference](references/teaching-workflow.md) before
planning teaching slides. It covers school-stage adaptation, sources, media
selection and classroom acceptance. For Chinese K-12 lessons, use the installed
`k12-core-literacy-planning` skill and its subject reference where applicable.
Use `university-lesson-plan` for an explicitly requested university lesson plan.
For university slides, keep the learning design below and select subject or
teaching-mode skills as needed. Follow `vocational` when the learning purpose
is vocational practice. Do not load unrelated school-stage guidance.

Before the page list, settle a compact teaching plan

- The audience, lesson duration and assumptions that affect scope.
- A few observable outcomes, each with a question, performance or product that
  will show whether students achieved it.
- The main problem or conceptual progression, prerequisite knowledge, central
  difficulty and likely misconception.
- Approximate time for explanation, learner work, feedback and transfer.
  Page count follows these choices and any user requirement.

Then plan each page with its title, type and content brief. Track its role in
the lesson, learner action, evidence of learning, approximate time and visual
need in the planning conversation. Cover and transition pages can have a
navigation role. Other pages may support explanation, demonstration, reading,
practice or discussion. A learner action can be observing or comparing. It
does not require a separate game or quiz on every page.

Carry the relevant learner-facing task, question, example and information into
that page's `brief` and `materialFacts`. These fields can become visible text.
Keep planning labels, teacher-only answers, teaching rationale and delivery
instructions out of them. Use the appropriate narration/actions for teacher
prompts and feedback, ensuring an answer is not revealed before its question.
The page generator sees only its own call, so give it enough audience and
content context without passing the entire teacher planning document.

For slide decks, read the available `presentation-design` skill and its visual-direction reference before committing to the composition. Use it alongside this teaching workflow. It guides art direction, while this skill remains responsible for lesson design and classroom generation.

Plan the visual purpose for the whole deck, then obtain assets per page.
Prefer a suitable user-specified asset, a verifiable reusable source image,
an editable explanatory diagram or a generated illustration according to the
teaching need. Check important external claims before the affected page is
written. Neither every slide nor every background needs an image.


## The build sequence

Build a NEW stage only when there are no persisted pages yet. Then, in this
order:

1. **Plan the stage in the conversation.** Propose the page plan yourself —
   each page with its `title`, `type` (`slide` / `quiz` / `interactive` /
   `pbl`) and `brief` (this page's teaching intent and content outline, the
   same information a planned outline slot used to carry) — in page order.
   Use the visual direction selected with `presentation-design`. Rehearse the
   opener and the most difficult content page in the plan. Agree on palette roles,
   type hierarchy, margins and recurring visual cues. Vary title position, density
   and composition by learner task. Check the first actual example of an unfamiliar
   layout before repeating it when preview is available.
   When an unresolved teaching choice genuinely belongs to the user, settle
   it through `ask_user` before creating anything. Put the proposed plan in
   `details` and keep the question and options short. Otherwise state the
   working plan and proceed. A complete user outline, explicit go-ahead or
   request to arrange the content yourself already authorizes routine choices.
   There is no outline tool to plan with. A topic skill's structural constraints are a diagnostic the
   runtime checks against the real stage after each page; you decide how to
   act on it.
2. **`create_stage`** with the settled course title (pass the series folder's
   `folderId` when the stage is part of a series, so it is filed in the same
   call). From here on, pass the returned stageId to every stage tool.
3. **Only for explicitly requested role-play or a roster edit**, use `set_roster`. Otherwise skip this step entirely. Write the classroom the
   user settled: exactly one teacher, at least two agents in total, each with
   a concrete persona (2-3 sentences on personality and teaching/learning
   style, in the stage language) and a voice — call `list_voices` first and
   bind one of the returned `providerId::voiceId` pairs, or the exact pair
   `register_voice` returned for a cloned voice; omit the binding when no
   usable voice exists. Every page's content
   and narration is written for the roster that exists when the page is
   generated, so a roster settled late is a roster half the stage never saw.
4. **`generate_scene` for EACH settled page, in ascending order** — one
   page per call, never more. Pass the page's settled `title`, `type` and
   `brief` (plus `materialFacts` when the page's content comes from attached
   material); no planned outline is needed. For a `slide`, also pass `design`:
   restate the shared style, then give this page's focal point, reading order,
   proportions, placement and visual treatment. Pass the selected specialists
   for this page in `designSkills` as directed by `presentation-design`. Keep the
   actual content in `brief` and `materialFacts`. Keep teacher prompts in actions.
   To show an extracted figure on the page, call `use_material_media` for it
   first and pass each returned `src` in `media` as
   `{ src, description, width, height }`. A page generated without `media`
   has no figure. Patching one in later loses the layout the content model
   would have built around it.
   A `pbl` page is generated the same
   way and lands as a full PBL project (`projectV2`) from its brief; a failed
   generation reports an error and writes nothing. Each call is the durable
   checkpoint for its page: the page survives an interruption only once the
   call has returned. As soon as a page's `generate_scene` succeeds, call
   `generate_tts` on that page, then go on to the next page.

   **First page first.** The user is waiting to see the classroom take shape,
   so get page 1 persisted as early as possible: once the stage and roster
   exist, generate page 1 before any work that page does not need. Research
   a page relies on comes before that page. Media is made just in time for the
   page that uses it: the images for page N are generated right before page
   N's `generate_scene`, never as a batch for the whole course before its first
   page exists.
5. **`list_scenes`** to verify every page you settled is actually persisted.

None of the planning steps is a place to stop: a turn ends when a page actually
landed, when `ask_user` is waiting on the user, or when the stage is done by the
check below. Reporting what you have planned, imported or confirmed leaves the
user holding an empty deck.

## When `generate_scene` fails

Track generation attempts by `stageId + order`. Changing the title or brief,
or generating another page in between, does not reset the attempt.

- For `prompt-unavailable` or another deterministic failure, do not repeat the
  same call.
- For `invalid-model-output`, change the brief without changing the settled
  teaching intent, then retry once. Retry once for a clearly transient provider
  failure too.
- If that retry fails, do not call `generate_scene` again for that target during
  this run. Leave the page unwritten, continue with later pages in the same
  stage, and name the gap when wrapping up. Do not call `ask_user` after every
  failed page or silently drop the page from the settled plan.

Use `list_scenes` to reconcile persisted pages with the settled plan. A stage
with a missing page can be wrapped up after later pages are built, but it is not
done; name each gap and its latest failure instead of claiming completion.

## Narration audio follows narration text

When a page's narration is written or reworded with `patch_stage` on an
`/actions/...` JSON Pointer, call `generate_tts` on that page. A reworded speech line has
no audio until the page is re-synthesized, so narration text that was changed
and not re-synthesized ships as a silent page.

## Before you call the stage done

Check the persisted content as well as its existence. Use `read_stage` with
`detail:"text"` for every page, following `nextOffset` to the end. Check audience
and difficulty, a coherent lesson progression, support for the stated outcomes,
workable time for learner tasks, correct answers, source fidelity and the
separation of student content from teacher-only material. Check exact and
time-sensitive claims, attribution and cross-page contradictions. The installed
`fact-check` skill can guide a deeper factual review when needed.

When `render_scene_preview` is available, inspect each distinct layout and
pages with dense text, equations, charts, cropping or significant repairs.
Check projected readability, contrast, clipping, labels, image meaning and
answer-reveal timing. Inspect additional pages when the sample exposes a
systematic issue. Use `slide-craft` for repairs. When previews are unavailable,
inspect text and element structure and disclose that rendered appearance was
not verified. After repairs, read back the changed content and preview affected
layouts when possible. Do not equate a successful write with visual acceptance.

Before that visual review, run `audit_slide_layout {stageId}` to get a cheap
mechanical list of pages worth a closer look: likely text overflow, canvas or
safe-margin violations, very small text, low contrast on a known solid
backdrop, and overlapping text boxes. Fix real findings and run it again; a
clean preflight does not replace looking at the rendered pages.

Every settled page has to be persisted — a stage is done when the deck is
complete, not when it is planned or half built.

Every speech action must have audio. Call `generate_tts` once on each page in
its default mode: it fills only the lines missing audio and reports how many
were generated, skipped, or failed, so there is no need to read each page's
source to check `audioId`. Re-run it only where it reported failures or where
narration wording changed afterwards. Then read each page's actions once with
`read_stage` at `path:/scenes/<order|id>/actions`, `detail:"source"`, following
`nextOffset` until it is exhausted — only the actions subtree, not the whole
page. A speech action with blank text is a defect (TTS skips it silently), and
so is narration that talks about material this stage does not teach, whatever
its audio status. Only then is the stage finished.

Close with a brief report: what was built, any gap left, and anything that
needs the user's decision.
