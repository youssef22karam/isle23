# Isle — Tropical Archipelago Explorer

An endless procedural archipelago rendered entirely with WebGPU (React + Vite + Tailwind shell, single-file build):
Tidewater's sea, boat, sky and lighting over island29's islands, with lakes, rivers and wetlands you can dive into.

```
npm install
npm run build        # -> dist/index.html (everything inlined)
```

Sources over 30 KB are mirrored as byte parts in `<file>.parts/` (`node tools/split.mjs` after editing a whole file,
`node tools/reassemble.mjs` to rebuild the wholes from the parts).

## Distance LOD: full plants near, simplified mid-range, cross-plane imposters far away

The old level-of-detail scheme (three meshes per plant: fine, coarse and an ultra-low "far silhouette" mesh) is gone.
Flora now uses a **distance LOD** with three bands, chosen plant by plant by each plant's own distance:

| band | what is drawn | from (High tier) |
| --- | --- | --- |
| near | the full 3D model | 0 m |
| mid | the simplified model | `simple` (e.g. broadleaf 35 m, shrubs 20 m) |
| far | a **cross-plane imposter**: 2 vertical planes crossing at the trunk (+1 horizontal plane through the canopy for trees, shrubs, rocks and logs; lily pads are one horizontal plane) | `flat`, never beyond half the species' draw distance (broadleaf 108 m of 580 m) |

Same density, same count in every band: nothing is thinned to save triangles. The imposters (`flora/Imposter.js`) are
baked at load time from every variant's **full-detail** model with a small CPU rasteriser into two atlases: colour
(albedo, leaf-card coverage) and normal (tree2's lighting normals, ambient occlusion, foliage share). The plant
material shades them with those normals turned by the plant's own rotation, the same albedo and translucency, and the
model's wind sway by height - so the far half of the forest looks the same at 2-6 triangles a plant instead of
22-1,186. Bands still hand over through the per-plant screen-door cross-fade; far shadows come from the imposters.

**Grass**: both wrapped grids are tile-sorted; each pass submits only the tiles inside the fade ring and its view
(about 70 % of the submitted grass triangles used to be collapsed or off-screen).

**Kelp forests (sea)**: the same distance LOD under water - 8-row leaves to 20 m, 4-row leaves to the hand-over at
46 m (x detail scale), then **one cross-plane imposter per kelp column** (8 triangles instead of its hundreds of
leaves) drawn per pixel with its spiralling strands and rows of blades in the leaves' own colours, swaying and leaning
like them. Across the hand-over the column's leaves dissolve one by one while the imposter comes in. Kelp weeds
(columns and ribbon-weed clusters) are **25 % fewer**.

**Resolution per tier**: Light renders at **720p**, Balanced at **1080p**, High at **1440p** (by the canvas' short side,
never above the screen's native resolution, kept on every resize).

All shaders touched here (plant material in every pass, kelp leaves / imposters in every tier, shadows on and off)
were compiled and their pipelines created with Tint through Dawn's null backend.

## Performance pass: Light tier aimed at 40+ fps, with no dynamic resolution

Everything below is a fixed saving; nothing adapts to the frame time. `?q=light` (or the phone default) is the tier it was tuned for.

**Work that was wasted in and around the sea kelp**

| what | change |
| --- | --- |
| old sea floor shaded, then covered by the kelp seabed | the kelp world is now drawn **first** in the opaque pass (`SceneRenderer.onOpaqueEarly`, a new `before` hook in `MeshRenderer`); the depth test rejects the old terrain's hidden fragments before its shader runs. Only the additive glints still go after the scene. The per-frame 11×11 "seakelp mask" (nothing read it any more) is gone. |
| grass drawn underwater / over open sea (~400k vertices) | `FloraGrass` hides both layers while the eye is under water or no land lies within 150 m (checked every 24 frames); Light also plants fewer tufts and scatters for 1 ms/frame instead of 2 |
| sky and clouds ray-marched under water | `cloudsParams.viewSteps`: under water the sky is the cheap panorama (0 steps); above water Light uses 5 steps instead of 8; the image-based-lighting refresh pauses under water and runs every 10 s on Light |
| ocean FFT every frame | every 3rd frame under water (all tiers), every 2nd above water on Light, always given the time since its last run so the waves keep their speed |
| shore simulation every frame | runs only with land within 640 m of the eye and only above water (6 s grace), see `updateActivity()` |
| spray / breakers | spray dispatch and draw stop 3.5 s after the last emitter, breakers stop when the home beach is > 700 m away |
| water SSR | off on Light, and with it the half-resolution depth pass that only fed it |

**Why the kelp world itself was heavy**

* **Culling and draw calls:** every layer walked every active chunk (up to 128, drawn *behind* the camera too). Now `Marine.update()` keeps the chunks whose square is inside the reach (240 m × `det` under water, 175 m × `det` above, nothing from > 70 m above the sea), tests each chunk's box against the view once, and every layer walks only those, each inside its own reach. The cell walk merges neighbouring runs across rows. Verified against the original implementation on 6 000 random cameras/chunks: the same instances, fewer draws. The HUD's draw counter now includes the kelp draws.
* **Detail distance (`det`)** is 0.62 on Light / 0.8 on Balanced: every layer's draw distance, the leaf fade and the underwater haze follow it. At most 36 chunks are active on Light (64 Balanced).
* **Its own shadow map:** Light has none (the shader's `NOSH` path), Balanced a 1024 map filtered with 4 taps that re-bakes every 55 m instead of 34 m.
* **Seabed and rock shader (Light):** 8 texture reads instead of ~17 (two noise-scale detail samples dropped, the rarely used skins sampled only for their material), the ground-colour masks (4 fbm's) computed per vertex, 1 caustic net instead of 3, one openness lookup instead of two, no Fresnel reflection term. Balanced also gets the per-vertex masks.
* **Leaf shader (all tiers):** the zone tint (an fbm) and the openness of the water round a leaf are computed per vertex instead of per pixel.
* **Scatter:** fish per school 320 → ~100 (Light), pebbles/rocks/carpets/corals thinned on Light and Balanced.
* **Chunk streaming:** at most one build per 200 ms (Light), no building under deep open water while above the sea, and the three CPU stages of a build (surface nets, scatter, buffers) each run in a frame of their own.

**Quality.js** (`light`): fixed render scale 0.8, shore sim 320², spray 4096 + 1024, `ssr: false`, `cloudSteps: 5`, `fftEvery: 2`.

Checks that run without a GPU: all kelp shaders compile with Tint (Dawn's null backend) in every tier with the shadow map on and off, as full render pipelines; the new cell culling draws exactly the instances the old one did.

## What this revision changed

### The sea from the inside: kelp forests, coral reefs, mantas

`src/isle/marine/` grows the whole of [Abyssal Garden](https://github.com/youssef22karam/seakelp) over the bed of the
archipelago's sea, the way the fresh-water kelp grows in its lakes — its models, motion, colours and sound carried over
and re-cut for an endless, streamed world (the Garden was one hand-laid valley with every leaf an instance of its own;
here leaves are baked into models with three levels of detail):

| where | what grows |
| --- | --- |
| the shallows (1.5 – 12 m) | **coral reefs** in patches: branching and fan corals (reds, pinks, orange, yellow, blue, violet — they fluoresce, so they keep their colour at depth), organ-pipe tubes, barrel / vase / bowl sponges, turquoise tufts, ribbon grass, the glowing magenta ground cover |
| the shelf (7 – 34 m) | **kelp forests**: columns of three spiralling strands hung with leaves from the bed to just under the surface, crowns trailing there, gold and green specks of light adrift among them; sponges and corals on the forest floor |
| violet grottos | kelp and ribbons turn purple and iridescent |
| the deep floor | bare — the kelp stops where the light does |

A kelp column is a stack of 6 m segments (any number of bodies and a crown), so it is as tall as the water over it; one
sway function of height above the bed moves every segment, so stacks stay joined. Leaves wave along their own normals,
glow gold against the sun, and turn to mist against the mask. `MarineLife.js` adds schools of reef fish (silver-blue,
yellow, orange, electric blue) and manta rays that ring through the deeper water — vertex-stage only, nothing simulated.
`MarineAudio.js` is the Garden's procedural soundscape (rumble, surface wash, water rush, bubbles, chimes, whale calls),
heard only under water. Everything is lit by the scene's own underwater lighting (caustics, water-column colour) and
seen through the island's own underwater view (shafts of sun, scattering). Fresh water keeps its own growth.

`node tools/marine-preview.mjs out` renders the real scatter and models to PNGs with a small software rasteriser (a kelp
forest, a reef, a look up through the crowns) — to judge shapes, densities and palette without a GPU.

### Levels of detail hand over gradually — nothing pops

Level of detail used to be chosen per 32 m **cell**, by the distance of the cell's centre: a whole square of plants
swapped models at once, and a bush three metres away could be drawn with its far model because its cell's centre was
beyond the switch. Now (`Flora.js`, `FloraMaterial.js`, and the same in `marine/`):

* every plant is routed to its level by **its own distance** (re-routed every 3 m the eye moves);
* levels **cross-fade**: inside a hand-over band a plant is sent to both levels and each is drawn through the complement
  of the other's static 4×4 screen-door, so every pixel is drawn exactly once all the way through;
* each plant goes through the band a little sooner or later than its neighbours (±8 %), so no ring of change sweeps
  the forest;
* the far haze is thinned plant by plant in the shader — each comes back at its own distance, growing in — instead of
  whole cells changing their count;
* if a level's budget is full, plants go to the next coarser level *drawn whole* rather than being dropped.

### Bushes: grounded, and off the beach

* The "flying" bushes: shrub and elephant-ear stems were only built in the finest model, so every coarser one was a
  clump of leaves hanging in the air. Stems are now built at every level of detail.
* No shrub of any kind (leafy, flowering, elephant ear), banana, tree fern or wildflower grows on the sand any more:
  the sand mask is dilated one lattice step and anything on it is refused.
* Calamites is removed from the project (species, planting table, docs).

## Earlier revision: the plant cover

### Flora: every island is planted, by environment

`src/isle/flora/` covers the islands with the plant library of [tree2](https://github.com/youssef22karam/tree2), used
exactly as authored — its geometry builder (`builder.js`), every tree and plant generator (`species.js`: broadleaf in
four palettes, coconut palm, tree fern, tropical banana, mangrove, bald cypress with Spanish moss, dead snag, leafy /
flowering / elephant-ear shrubs, sedge, reed stands with cattails, lily pads with lotus blooms, cypress knees,
fallen logs, mossy rocks, wildflowers), its painted leaf atlas (`atlas.js`) and its GPU grass tufts.

What grows where (`Flora.js`) is read from the island at virtual coordinates — so a place grows the same plants every
time, across floating-origin shifts — from the very masks the ground is painted with (beach sand, bare rock, slope) and
island29's hydrology (lakes, rivers, channels, swamps, estuaries, distance to the sea, boat channels):

| environment | plants |
| --- | --- |
| beach strand | coconut palms in groves **leaning out over the sand toward the sea**, beach-grass tussocks (no bushes: shrubs keep to the soil behind the beach) |
| coastal lowland | coconut groves, bananas in clearings, shrubs, wildflower meadows |
| rainforest hills | closed broadleaf canopy (now and then a flame tree), tree ferns in humid hollows, elephant ears, shrubs, fallen logs, mossy rocks, emergent palms |
| high slopes | cloud forest: tree ferns under thinner, smaller broadleaf |
| rivers and lakes | reeds and cattails at the waterline, sedge banks, tree ferns, bananas, lily pads |
| swamps | bald cypress with Spanish moss, cypress knees, dead snags, dense sedge, reeds, elephant ears, lilies — boat channels left open |
| estuaries | mangroves on stilt roots standing in the water |

Rendering (`FloraMaterial.js`): one instanced layer per species variant and level of detail (tree2's own fine and
coarse models), streamed in 32 m cells, view-culled per pass with `engine/CellCull.js`, shadows in every cascade (the
coarse twin carries the near plants into the far cascade), tree2's wind (height-weighted sway, travelling gusts, leaf
flutter) driven by the scene's wind, alpha-tested leaf cards with foliage translucency, all lit by the scene's own
lighting. Plants shrink away at the end of their range and thin out in the haze; the grass is two GPU-rooted wrapped
grids that follow the eye and read the ground's own masks (no grass on sand, rock or under water). Draw distances,
density and budgets scale with the Quality tier.

## Earlier revision: triangles and shadows

### Triangles: far fewer, same picture

Every instanced detail layer (the rocks on land, and the kelp / reeds / stones under fresh water) used to be drawn
whole — the full disc round the camera — in the main view and then again in every shadow cascade. Most of those
triangles were clipped after their vertex work was done.

`src/isle/engine/CellCull.js` now writes each layer's instance buffer cell by cell in *sector order* (by bearing
from the eye) and every pass draws only the runs of cells whose bounds meet **that pass's own frustum**:

| pass | drawn before | drawn now |
| --- | --- | --- |
| main view, landscape | 100 % of the disc | ~28–34 % |
| main view, portrait phone | 100 % | ~11–16 % |
| shadow cascade 0 (near, every frame) | every near caster | ~4 % of them |
| shadow cascade 1 (every 2nd frame) | every near caster | ~27 % |
| shadow cascade 2 (every 4th frame) | every near caster, full detail | far-LOD stand-ins (about 1/8 of the triangles) |

Nothing visible is dropped: a cell's bounds hold every instance at its largest scale and full geometric reach.
Densities, draw distances, LOD distances and capacities are untouched,
and the water is not involved at all.

Also: the ground is drawn *after* what stands on it (early depth rejection instead of shading hidden terrain), the HUD
only touches the DOM when something changed, and the always-visible controls no longer blur the canvas behind them.

The menu (☰) shows a live `triangles · draws / frame` read-out under **Quality**.

### Shadows: cheaper, cleaner

* Near cascade: contact-hardening filter in 5 depth loads + 8 bilinear comparisons (was 9 + 12 unfiltered loads), with
  a fixed dither — the old per-frame noise expected a temporal resolve this build does not have, and boiled.
* Other cascades and the water: a 3×3 tent filter in 4 bilinear comparisons (was 5 rotated taps): no noise.
* High tier shadow map 2048 → 1536.

### Water surface

* **Swamp algae** rewritten: an exact integer-lattice noise (the old `fract(sin(dot()))` hash broke into hard squares
  on phone GPUs), domain-warped mats that gather along the banks, clumpy feathered fringes, and every scale filtered
  by the pixel's footprint so distant water no longer shimmers into dashes. Covers roughly a quarter less water.
* **No clouds in water reflections** (`skyReflectionRadiance`); the land still reflects.

### Fresh water

* Kelp and weed blades are a clearer green-gold in lakes, rivers and wetlands, with more light through the blade.

### Interface

* Full-screen button in the top-right rail (key `F`); controls respect the safe area.
* The boat prompt ("board / take the helm / leave") is a small chip over the right-hand controls and the speed gauge a
  slim strip at the top, instead of a stack across the middle of the view.

## Checks that run without a GPU

```
node tools/test-cull-views.mjs        # culler vs the engine's own cameras: nothing in view is left undrawn
node tools/test-cull-freshwater.mjs   # freshwater growth buffers hold exactly what the original loop put there
node tools/algae-preview.mjs out.png  # renders the algae pattern (exact port of the WGSL) for tuning
```
