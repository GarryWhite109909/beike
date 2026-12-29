---
name: slide-copy-editor
title: 演示文稿叙事与中文文案审校
description: >-
  Prepare, rewrite or review a complete presentation. Build a coherent audience journey,
  make each slide advance a clear idea, and edit Chinese slide copy for specificity,
  speakability and factual integrity. Use for new decks, course slides and deck rewrites.
metadata:
  role: supplemental
---

# 演示文稿叙事与中文文案审校

This skill complements the chosen slide renderer and visual-design skills. It owns the
audience journey, claims, wording and speaker notes. The renderer owns the composition
and editable output. Do not change a visual system while doing a copy-only edit unless
text length makes the existing layout unreadable.

## 1. Start from the audience

Before drafting, record in a short plan:

- Who will see this, what they already know, and the room or screen context.
- What they should be able to explain, judge or do at the end.
- The central claim in one plain sentence.
- What evidence, examples and source materials can support it.
- What is unknown, simulated, disputed or only an interpretation.

For a teaching deck, describe the learner's starting idea and the changed understanding
or action expected at the end. Prefer one concrete case that develops through the lesson
when it helps learners connect the steps. Mark invented classroom scenarios and sample
numbers as simulated wherever they appear.

## 2. Plan a reasoned journey before writing slides

Make a page-by-page outline. For every slide, specify its job, the new thing the audience
will understand, the evidence or example, and the handoff to the next slide. Read the
titles alone in sequence. They should form a coherent line of thought, not a table of
contents, a stack of slogans, or repeated versions of the central claim.

Use a suitable progression for the task. A lesson might start with a surprising case,
separate what is known from what remains unknown, introduce a tool, apply it to a
continuous example, let learners use it, then state what to do next. Do not force a case
study, three-part structure, fixed page count or repeated template when the material
does not support it.

## 3. Give each page a useful claim

Write a takeaway title that makes a specific claim, result or decision visible. The
content should show why that title is true through a source-backed fact, a transparent
example, a diagram of a real relationship, or a learner action. If the title could fit
any deck in the subject, make it more specific or treat it as a section label.

On-slide copy is the material the audience needs to read, compare or act on now. Put
full explanation, transitions, caveats that need spoken context, and source details in
speaker notes when the slide remains accurate without them. Keep essential qualifications
next to a number or claim. Do not hide the answer on a practice slide or reveal it in a
decorative cue.

## 4. Edit Chinese without flattening the speaker

Revise for the medium, audience and supplied writing samples. Remove a phrase only after
asking what information it contributes. Look especially for:

- An abstract verb with no actor or action, such as “赋能”, “打造”, “闭环” or “抓手”.
- Grand conclusions, generic exhortations and “未来可期” sentences that add no evidence.
- A vague source such as “研究表明” without the source, population or scope.
- Mechanical three-part lists, mirrored transitions, repeated slogans and redundant
  paraphrases of the title.
- Conversational filler that belongs neither on the slide nor in a spoken explanation.
- A title that names a topic but does not tell this audience what the evidence shows.

Restore the actor, action, object, observed result and evidence when they are available.
If the material does not contain those details, leave the gap visible, ask for a source
only when it changes the conclusion, or narrow the claim. Never add a date, sample size,
quote, causal explanation, success threshold or personal story to make prose feel vivid.
Do not use a synonym to disguise an empty claim. A formal or technical expression is
appropriate when it is accurate and the audience can understand it.

Do not optimize for AI-detector scores or make a promise that the text will evade them.
The goal is clear, specific communication with preserved meaning and authorship.

## 5. Keep the presentation teachable

For a classroom slide, keep the evidence and the exact student question visible together.
Separate the task, time available, expected output and how responses will be checked.
Put facilitation steps and a useful explanation of likely answers in teacher notes. Any
sample answers, success criteria, invented cases and classroom statistics must be labelled
so the teacher can distinguish them from observed results.

Speaker notes should sound like a teacher who understands this material, not a transcript
that mechanically reads every bullet. They may explain a source, a limitation, a transition
or a likely misconception. Keep them useful and concise. Do not insert new facts absent
from the slide sources.

## 6. Run a content and language audit

Before export:

1. Read the title sequence by itself and fix jumps, repeated conclusions and empty headings.
2. For each slide, identify its claim, support and audience action. Rewrite, merge or remove
   pages that repeat a point or have no useful support.
3. Check every number, quotation, named example and causal statement against its source.
   Keep source, date, population, denominator and limitations when material.
4. Label inference separately from observed fact. Label teaching simulations on the slide
   and in the notes. Preserve uncertainty instead of polishing it away.
5. Read the copy aloud. Remove scaffolding and stock transitions. Keep technical language
   that carries necessary meaning.
6. Recheck projection readability and text fit after editing. Do not shrink type to preserve
   filler. Revise the copy or layout and inspect the exported deck.

Report unresolved source gaps or wording choices that require the teacher's judgment.

## Research references

These projects informed the general workflow decisions. This skill is an original
presentation-specific adaptation and does not copy their rule text or examples.

- Humanize PPT, audience-state-transfer outlines, page intent and presentation checkup.
  https://github.com/LearnPrompt/humanize-ppt
- humanizer-zh-cn, Chinese-first editing that restores actors, actions and evidence while
  protecting facts. MIT-licensed upstream material is not copied into this skill.
  https://github.com/holygeek00/humanizer-zh-cn
- humanize-presentations, a post-render editing and validation workflow for existing PPTX.
  https://github.com/dmmdea/humanize-presentations
