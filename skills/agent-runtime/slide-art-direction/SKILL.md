---
name: slide-art-direction
description: "Choose and direct photography, illustration, collage or reference-image reconstruction for a slide. Covers sourcing, image prompts, subject continuity and editable overlays."
metadata:
  title: "配图与视觉指导"
  role: supplemental
  slideGuidance: >-
    Use supplied media only. Respect aspect ratio, preserve the informative detail, put text in quiet space and keep labels editable. If media is absent, use a complete type-led composition without placeholders or invented graphics.
---

# Image art direction

## Decide what an image contributes

Name exactly what the viewer should see, infer or question. If the object,
gesture, location or visual evidence cannot be specified, reconsider the image.
Honor user-selected assets. Check actual contents, resolution, rights, source,
subject, orientation and whether a crop removes evidence. Use `use_material_media`
for attached media. When search is available, seek a primary or reusable source
by object, action and context. Inspect the original and record attribution.
If authenticity matters and the source is missing, leave the claim unresolved.

## Direct the picture

For an illustration, use `generate_image` if available just before its page.
Write the prompt with the learning purpose, a concrete subject and action,
point of view, visual medium, light direction, palette, framing, intended
aspect ratio, crop limits, empty text area and exclusions. For a series retain
only the necessary constants and change viewpoint or action deliberately.

For a fictional dormitory curtain problem one possible brief is a close view
of a student's hand clipping a curtain to a bunk rail, side light from a
window, tactile fabric and a plain upper left for the question. The clip and
rail must both be visible. Exclude writing, brands and identifiable faces.
Verify the actual connection before use. This illustration cannot prove how
many students use the workaround.

Pass the returned asset ID and accurate description in `media`. If a full-page
reference contains text, decompose its purpose into background, subject, layout
and editable copy. Replace baked-in labels only with a clean underlying asset.
Do not overlay duplicate text or promise automatic extraction. When the image
fails, recompose around a verified detail, diagram or typography. Preserve
source captions, mark hypothetical scenes and inspect the final crop.

For a newly generated slide using this method, include `slide-art-direction` in
`designSkills` and express the page-specific decisions in `design`. For an
existing page, follow the requested editing scope. Keep the teaching method
and any supplied template in force.
