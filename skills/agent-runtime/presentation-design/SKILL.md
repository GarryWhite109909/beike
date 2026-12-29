---
name: presentation-design
title: "演示文稿视觉设计"
metadata:
  role: supplemental
description: Direct a new presentation or whole-deck redesign. Choose a visual concept, a production workflow and the smallest useful combination of slide specialists. Handles custom aesthetics, supplied references, editable decks, teaching slides and visual critique. Pair with stage-design for a new classroom.
---

# Presentation design

Act as the presentation’s art director. Make visual decisions from the brief, audience and evidence. The goal is a deck whose form makes its purpose easier to understand, remember or act on. Do not apply a fixed theme by audience, subject or industry.

## Select the workflow

Use the installed skill catalog and native `read` on the actual SKILL.md of each
chosen specialist. Follow the current user request, capabilities and deliverable.
Skip unavailable skills. Do not ask the teacher to choose tools. For a direct
specialist request, use the same workflow boundaries.

- A complete deck request follows `ppt-workflow` for the shared end-to-end loop:
  evidence and narrative, one deck-wide visual contract, per-page production,
  `audit_slide_layout` preflight, rendered visual review and the deck-level check.
  This skill owns the art direction that loop restates on every page.
- A new classroom uses `stage-design` and any selected teaching method. Keep its
  lesson structure. For a new deck or a visual overhaul read
  [visual direction](references/visual-direction.md).
- Keep an uploaded presentation intact with `pptx-import`. New content in its
  layouts uses `style-clone`. For a single matching page use `page-clone`.
  A source deck may supply facts alone. Never inherit its styling by accident.
- A local correction stays with `pro-editing` and, for geometry, `slide-craft`.
  Consult `slide-dsl` for unfamiliar fields. Preserve untouched pages, assets,
  speech and order. Whole-deck redesign still follows the editing workflow.
- An interactive experience that depends on learner input can use
  `interactive-lab` or `deep-interactive` when supported. Plan a meaningful
  static equivalent for a slide export. Keep unsupported effects out of promises.

## Choose an idea that survives a difficult page

For an open brief, develop two materially different treatments around the same
real content. Compare an opening, the hardest explanation and a learner task
under each. Vary how information is revealed, the visual subject and the
composition. A palette swap alone is insufficient. Consider an original third
idea if both are generic. Check hard constraints first, then learning value,
readability, distinctive fit, available assets and editability. Choose the one
that works across the sequence. When the user delegates, decide and proceed.
Give a short rationale in classroom language when useful. A fixed template or
precise reference can settle this choice immediately.

Build a concise visual specification with a recognizable subject, palette values
and roles, actual type scale, alignment anchors, image treatment, a repeated
cue and deliberate exceptions. No preset lookup by grade, topic or profession.
Use the same criteria for a style the user names or one you invent. If the user
asks for alternatives, use comparable actual content and available previews.
Never create throwaway pages in a live course as a mood board.

## Compose skills by page

Pick methods by the work the learner must do. Read only the specialists that
change a decision. A style can combine methods. A new style need not have a name.

| Design problem | Read for this decision |
| --- | --- |
| Voice through type, whitespace, publication grid, Swiss, expressive poster, quiet reading, custom typography | `slide-typography` |
| Documentary detail, immersive photograph, original illustration, collage, image-led reference reconstruction | `slide-art-direction` |
| Quantitative comparison, research argument, evidence check, table, annotated chart | `slide-evidence` |
| Sequence, cause, spatial relation, model, process, editable explanatory drawing | `slide-diagram` |
| Staged discovery, prediction, live talk, learner decision, reveal timing or web playback | `slide-sequence` |

For example, on a magazine spread an image may lead while typography organizes
the caption. On a data page the evidence leads and keeps the same type hierarchy.
Choose a lead decision and resolve conflicts before generating. User constraints,
source integrity, accessibility and a visible teaching task outrank decoration.
For an unlisted aesthetic infer its concrete spatial, material and type properties.
Use applicable installed skills, including user preferences within their scope.

For each `generate_scene` slide, pass the exact names of the selected built-ins
with `metadata.slideGuidance` in `designSkills`. Only these short rules reach
the separate page model. Restate the visual specification and local composition
in `design`, including the focus, eye path, proportions, asset placement, editable
elements and what to leave out. Do this even with a specialist. Omit designSkills
where no specialist helps. Never pass workflow names, tool instructions or skill
bodies as slide copy. Use `media` for actual assets. Use `brief` and
`materialFacts` for learner content. For direct edits apply the guidance yourself.
For other page types use their own tool fields.

## Test and revise

Inspect the first rendered use of a risky composition with `render_scene_preview`
when available. Check the learner's first glance and the actual evidence at
projection size, then compare the next page for rhythm. If one page fails,
change the local composition, crop or chosen specialist. If a repeated convention
fails, fix the shared specification and the affected pages. Preserve approved
content. Recheck the repair. When visuals are unavailable inspect the saved
structure and state which visual checks remain open.

## Design the deck

Understand the communication task before styling. Identify who is viewing, what they know, what they should understand or decide, where and how they will view the slides, and what evidence and assets are available. Ask only when missing information would change the design materially. Otherwise make a reasonable assumption and state it briefly.

Form a visual concept from the specific topic and its angle. It may be typographic, photographic, diagrammatic, editorial, illustrative or restrained. Prefer a recognizable idea that carries meaning over generic business decoration. Establish a compact system for background, palette roles, type hierarchy, spacing, alignment and recurring cues. Keep that system coherent while giving each page a composition suited to its content.

Plan the story and the visual sequence together. Give each page one job. Choose a page form that helps the audience perform that job, such as noticing, comparing, following a process, interpreting evidence, understanding a mechanism, discussing a question or deciding what to do. Use meaningful variation across the deck. A consistent visual system does not require identical layouts.

Select, create or omit imagery according to its contribution. Combine text and imagery as one composition, including crop, tonal range, focal point and clear space. Keep evidence, labels, charts and diagrams legible and editable when readers need to inspect them. Never use generated imagery as proof of a real person, event, product or finding.

Review the actual rendered slides at their intended viewing size. Check the deck as a whole and individual pages for hierarchy, rhythm, legibility, contrast, image fit, accurate meaning, spacing and accidental sameness. Correct the design where the rendered result weakens the communication. Read the supporting reference for specific design decisions.
