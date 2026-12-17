# Grass Clipper

A first-person browser game. A huge meadow of waist-high grass, a nail clipper and a farmer who would love to sell you something better. Clearing it takes about three hours.

## Play

```sh
pnpm install
pnpm dev
```

| Key | Action |
| --- | --- |
| WASD or arrows | Walk, or drive the riding mower |
| Shift | Run |
| Mouse | Look |
| Click or hold | Cut |
| 1 to 6, or scroll | Switch to a tool you own |
| E | Trade with the farmer, when you're at his stall |
| Esc | Pause |
| M | Sound on or off |

On an iPhone or iPad, put a thumb down on the left of the screen and a stick appears under it. Push it all the way to run. Drag anywhere else to look. Hold Cut to cut, and drag it to aim while you do. Tap the hotbar to switch tools and tap Shop at the farmer's stall. Added to the home screen, the game opens full screen.

## How it plays

Every blade you cut pays one bCoin. Spend them at the farm shop next to where you start. The farmer sells tools in order, each one faster than the last:

| Tool | Price | How it cuts |
| --- | --- | --- |
| Nail clipper | free | One blade per snip |
| Scissors | 2,500 | Every blade in a small patch |
| Sickle | 12,000 | A wedge in front of you, swing after swing |
| Lawn trimmer | 45,000 | A spinning line held out where you look, while you hold the mouse |
| Lawn mower | 140,000 | Everything under the deck as you walk |
| Riding mower | 350,000 | A garden tractor with a 1.9 m deck. It cuts at two and a half times walking pace. |

He also sells up to three robots (8,000, 50,000 and 150,000). Each one finds grass on its own and cuts it at half your pace with whatever tool you buy it. They start with a nail clipper and climb the same ladder as you, a little cheaper.

Grass grows back while you play. A blade snipped out of tall grass is back in about nine minutes, and the edge of a mown patch creeps in a row every twenty or so. Ground with no grass next to it stays clear, so the meadow can be finished.

Two cows graze the meadow. Each eats about fifteen blades a minute, and every few minutes one of them leaves a pat. All the cut grass within two metres of it sprouts again, with a sunflower in the middle. Cows are solid, so walk or drive around them.

A day lasts seven minutes and a night three. Every night a UFO glides in and stops in the sky in front of you. Its beam turns about a hundred blades purple and tall, and each one pays 100 bCoins when cut, by any tool. That's roughly 10,000 bCoins a visit. You'll hear it coming.

Sunflowers come up now and then. Snip one with the nail clipper or scissors and the farmer pays 500 bCoins. Any other tool shreds it for nothing, robots included. A robot with clippers or scissors goes looking for them.

Clear the last blade and the sky goes dark for a fireworks show. The pause menu then offers a certificate PNG with your name and how long it took.

After three minutes without a key, click, scroll, mouse move or touch, the game pauses, and the robots stop with it. Progress saves every few seconds and when you pause or close the tab. To erase it, choose "Start over" in the pause menu and type ERASE. The game runs in one tab at a time.

## How it works

Three.js renders the meadow. Vite bundles the models and textures in `src/assets/` with the game. Web Audio synthesizes the sound.

- `src/field.ts` places one blade per cell of a jittered 20 cm grid, keeping the cells furthest inside an organic outline. The grid doubles as the lookup for picking, for the tools' cutting areas and for regrowth. Picking runs the grass shader's wind and push math on the CPU, so the crosshair selects the blade you actually see.
- `src/grass.ts` draws the meadow in 12 m chunks with four levels of detail. Up close, each tuft has five leaves and some carry seed heads or flowers. You can aim at any leaf. The whole tuft shares one growth byte and one bit in the save. Far chunks draw fewer, wider blades with fewer segments. Only the bytes and density texels that changed are uploaded.
- `src/terrain.ts` draws soil, leaf litter and short turf. The density map stores the original cover and the amount still standing. Their difference gives the cut area even when loading an old save. Short blades and loose clippings follow the last mowing direction during play.
- `src/cows.ts` walks the cows from patch to patch. They graze where they stand, step away when you get close and drop pats that call `grass.sproutAround()`.
- `src/ufo.ts` picks a time at dusk for tonight's visit. The saucer glides in, hovers over the meadow ahead of you, beams it and accelerates away. Its hum is pitched by its speed toward you. Beamed blades get a byte of their own in `src/grass.ts` that the shader reads to draw them purple and taller.
- `src/robots.ts` gives each robot a target: a sunflower if it carries clippers or scissors, then the nearest grass, then the nearest patch no other robot has claimed. Machines prefer grass ahead of them, so they mow in lines.
- `src/touch.ts` draws the stick and buttons on phones and tablets. They feed the same player input and cut flag as the keyboard and mouse, and the game skips pointer lock.
- `src/cutting.ts` holds how each tool cuts, shared by you and the robots.
- `src/shop.ts` builds the stall and the farmer, who turns to face you and talks in a speech bubble. `src/icons.ts` photographs the tool models once at startup for the hotbar and the shop.
- `src/save.ts` stores a JSON header plus one bit per blade, in grid order so mown stripes compress well. Fields added after 3.0, like the cows, are optional, so older v3 saves still open. `src/vault.ts` compresses it and seals it with AES-GCM. The key comes from a secret in the game, a random salt made on your first visit and your browser, so an edited or copied save fails to open and the game starts fresh.
- The day-night clock runs off your play time, so a reload picks up at the same hour. Clouds drift above a fixed Alpine ridgeline as the sky blends from day to sunset. The trees by the fence use 3D meshes. Farther up the slopes, textured crowns face the camera. The meadow and tools share the same sunlight and reflections. A sharp shadow map follows the player. `src/playerShadow.ts` adds the gardener’s silhouette to this map as you walk or drive. A second map covers the trees, fences and farm, updating when the light moves. The same treeline appears in reflections on the tools. Static models are baked into one mesh per material. The game targets up to 120 fps during play and 30 fps behind menus. It reduces resolution only if gameplay averages below about 44 fps.
- `src/lens.ts` renders the landscape and handheld tools into one HDR frame on supported desktop GPUs. The lens samples both shadow maps along each viewing ray. The desktop renderer combines jittered samples from successive frames to reconstruct the full canvas resolution. It tracks camera and tool motion separately. Trees can break up shafts of sunlight even when the trees are outside the frame. The lens also adds contact shadows and adjusts focus as you look down to cut. Devices with a coarse pointer or without floating-point render targets use the direct rendering path.

## Asset sources

The following assets are available under CC0.

- [Poly Haven](https://polyhaven.com/license) provided the [day](https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky) and [sunset](https://polyhaven.com/a/qwantani_sunset_puresky) skies. Each WebP stores the upper hemisphere with the sun centered horizontally. The shader decodes the square root of the normalized radiance.
- The [grass](https://polyhaven.com/a/leafy_grass), [footpath](https://polyhaven.com/a/grass_path_2) and [wood](https://polyhaven.com/a/rough_wood) textures are 1K color and OpenGL normal maps from Poly Haven, converted to WebP.
- [Leaves Forest Ground](https://polyhaven.com/a/leaves_forest_ground) provides the woodland floor color and normals. [Withered Grass](https://polyhaven.com/a/withered_grass) adds thatch to the cut meadow and clippings to the tractor.
- tevy made the animated [dairy cow](https://tevy.dev/models/dairy-cow), [aspen](https://tevy.dev/models/aspen), [European beech](https://tevy.dev/models/european-beech), [hazel](https://tevy.dev/models/hazel-shrub), [Norway spruce](https://tevy.dev/models/norway-spruce) and [silver birch](https://tevy.dev/models/silver-birch). The distant canopy in `forest-detail.webp` uses renders of the hazel, Norway spruce, silver birch and [grey alder](https://tevy.dev/models/grey-alder).
- The [farmer](https://mint.gg/free-3d-models/farmer-in-overalls) comes from Mint. The game adds a skeleton so he can turn, nod and wave.
- The ridgeline comes from [Alps Field](https://polyhaven.com/a/alps_field). Three rocks from [Rock Moss Set 02](https://polyhaven.com/a/rock_moss_set_02) were simplified for instancing.
- [Blue Metal Plate](https://polyhaven.com/a/blue_metal_plate) and [Metal Plate 02](https://polyhaven.com/a/metal_plate_02) provided the brushed metal and galvanized finishes.

The original tree atlas in `woodland.webp`, surface scratches and leather and fabric textures were made for this game.

## Riding mower

[GT190.blend](art/GT190.blend) contains the editable tractor. The driver and contact shadow are hidden in the modeling view. Unhide both to inspect them. The game loads the compressed `src/assets/tractor.glb` and shares its geometry between the player, shop and robots.

Keep the names and pivots of the wheels, steering shaft and tachometer needle. The color layer holds the paint and baked shading. The ground shadow uses its alpha channel. The game adds the fabric, surface wear and twin headlights. The tire and deck materials use the same soil and thatch as the meadow.

To rebuild the model, enable both hidden objects for viewing and rendering. Export all objects from Blender as `tractor-source.glb` with UVs, active vertex colors and Y up. Leave animations off. Compress the export with gltfpack 1.3.

```sh
gltfpack -i tractor-source.glb -o src/assets/tractor.glb -cc -ce ext -kn -km -kv -vpf -vp 16 -vn 12 -vt 14
```

## Scripts

- `pnpm dev` starts the dev server
- `pnpm build` typechecks and builds to `dist/`
- `pnpm test` runs the field, economy and save tests
