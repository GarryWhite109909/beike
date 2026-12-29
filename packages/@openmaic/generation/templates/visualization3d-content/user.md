Create a 3D visualization widget for: {{title}}

## Visualization Type

{{visualizationType}}

## Description

{{description}}

## Key Points

{{keyPoints}}

## Objects to Visualize

{{objects}}

## Interactions

{{interactions}}

{{#if additionalRequirements}}## Additional Design Requirements

{{additionalRequirements}}

How to read these requirements: `parts` / `objects` carry the named components (keep their names and ids); `demo` / `demoSteps` describe what the finished device must actually do when it runs; `controls` / `parameters` list the knobs with their ranges and units; `presets` are named camera or state setups; `designIdea` is the teacher's own brief and outranks anything you would invent. Anything they leave unspecified is yours to design, but every field that is present must reach the page.

{{/if}}## Language

{{languageDirective}}

---

Generate one complete, self-contained HTML document for the widget above, following every requirement of the system prompt.

### Library loading
Load Three.js from the deployment through the importmap in the system prompt (`{{threeModuleUrl}}` for `three`, `{{threeAddonsUrl}}` for `three/addons/`). Never a public CDN, never a <script src> from another host, never an external image, webfont or network request; any texture is drawn on a `<canvas>` at runtime.

### Scene and parts
1. Start from the part table described above: stable ASCII `id`, Chinese teaching `name`, one-sentence `role`, an explode direction and a separation distance.
2. Build the geometry with rounded, turned, extruded and tubular solids (`RoundedBoxGeometry`, `LatheGeometry`, `ExtrudeGeometry` with bevel, `TubeGeometry`); the part count and the proportions follow the real instrument.
3. Separate materials by substance (metal / plastic / paper / rubber / glass) with a metalness-reflectance-roughness that reads correctly under classroom projection.
4. An apparatus page uses a light or neutral background, with ambient + hemisphere + key + fill light, so the device is clearly visible from every allowed camera angle.

### State and publication
1. Keep one state object and publish it through `publishState()` as `{ summary, state }`; `state` contains `exploded`, `selected`, `focused`, `playing`, `parts[{ id, name, moved }]` and `camera{ position, target }`, plus any teaching quantity you compute (voltage, current, measured value) with its unit.
2. Wrap the interaction in `<div id="experiment">` and keep exactly one observation script inside it.
3. Expose `window.__openmaic3d = { version: 1, parts, screenOf }` and resolve `window.__openmaicWaitForStaticRuntime` after the first drawn frame.
4. Initialization, every control, every teacher action and reset all go through the same render function and the same publication — no second rendering path.

### Interactions (all must work)
1. Rotate / zoom / pan with OrbitControls; click selects a part (highlight + name + role); double-click focuses and dims the rest.
2. Dragging a part moves it in the view plane, keeps the new position on release, and never rotates or zooms the camera meanwhile.
3. Explode is a continuous 0..1 control that separates the parts along their own directions and reveals their names.
4. The demo runs, pauses and resets with parameters that carry units and live values, computed with the real relation and stated initial conditions.
5. Reset returns parts, explode, selection, focus, parameters, demo time and camera to the opening view.
6. Bind real `pointerdown` / `pointermove` / `pointerup` events on the canvas, and give every pointer action a keyboard equivalent (Space, E, R, F, Esc, arrows, +/-).

### Layout and mobile
1. Stage on top, toolbar at the bottom; on a portrait phone the whole device stays visible and no control covers the model centre; touch targets are at least 44 px.
2. Read sizes from the container, call `renderer.setSize(w, h, false)`, size the canvas from CSS, and observe the container with `ResizeObserver`.
3. Button text stays visible (inherit the foreground colour; never `color: transparent`).

### Widget config
Embed the configuration used to build the page in a JSON script tag:

```json
{
  "type": "visualization3d",
  "visualizationType": "{{visualizationType}}",
  "description": "...",
  "objects": [...],
  "interactions": [...]
}
```

Return ONLY the HTML document.
