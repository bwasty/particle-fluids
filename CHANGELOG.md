# Changelog

All notable changes to `particle-fluids-three`. Versions are git tags `three-v<version>` on
https://github.com/bwasty/particle-fluids (branch `three-dist` holds the built packages).

## 0.4.0

- Waterlines: cells with a depth jump (a ball's waterline, water in front of water) are split at the
  exact crossing, averaged over a cell, instead of dropping whole 4 px cells. The 4 px stair-steps are
  gone; small notches remain where a jump crosses a cell diagonally. `water.ssm.innerSilhouettes = false` restores the old mesh.
- Calm water: `FluidWaterMaterial.calm` (degrees, default 10) eases nearly flat normals to up, so
  settled water's ripples stop bending the floor in bands.
- `caustics.calm` (default 0, off): fades weak caustics.
- `FluidSpray`: the app's fine splash droplets (isolated particles), with size, opacity and colour uniforms.
- Demo: no box outline by default (`?rim=1` brings it back): the app draws none, and its front edge read
  as glass. New checks: `?inner=0`, `?calm=`, `?ccalm=`, `?spray=0`.
- README: a note on three.js `compileAsync()` (the library doesn't call it; don't render while it awaits).

## 0.3.0

- Particle count with `shape` / `fillMask` is now exactly `count`: the refit takes the smallest lattice
  at or above it and thins the top layer evenly (it could miss by 9%, e.g. 35,766 for 32,768). Plain
  box fills are unchanged.
- `shape: { cylinder: { radius, height, depth } }`: the library derives the box and the starting water.
  `shape: 'cylinder'` with your own box and blocks still works.
- `fluid.centeredFrame()`: a scene group whose origin is the middle of the tank floor (it sets
  `fluid.frame` to its inner child), and `fluid.center`, the floor's middle in tank space.
- Docs: `caustics.followLight()` uses only the light's direction (position − target), never its position.
- Timing: the demo's `?water=flat` and `?surface=0` A/B switches, and three.js's compute GPU time in its
  benchmark; the README's new "Timing" section says how to time the water material and the surface passes.

## 0.2.0

- `FluidSurface`'s default water is now `FluidWaterMaterial`: the standalone app's screen-space
  shading (refraction offset, Beer–Lambert absorption with in-scatter, Fresnel sky reflection, sun
  highlight) as a TSL node material. `look()`, `setMaterial()` and `setAbsorption()` still work.
  The old transmissive water stays available as `new FluidSurface(renderer, fluid, { water: 'physical' })`.
- `FluidWaterMaterial` and `appSky` are exported.
- `FluidCaustics`: the light can come from any direction above the horizon (no longer only +x, +z),
  and can change every frame: `setLightDirection(v)` or `followLight(directionalLight)`. A light from
  below warns once and turns the caustics off instead of throwing.
- `FluidSurface.setColorDepth(metres)`: the depth that gets the full water colour, for shallow water.
  `setAbsorption` stays the physical-units knob (per metre of thickness).
- `FluidSimulation.addJet({ position, direction, radius, length, speed })`: a built-in pump; its fields are
  uniforms you can change per frame.
- `FluidSimulation.create({ shape: 'cylinder' })` for round tanks, and `fillMask` to trim the starting
  water to any container; the spacing is refitted so the count stays near `count`.
- `FluidSurface.cameras`: the cameras that run the screen-space passes. By default CubeCamera faces
  (probes) skip them and draw the last mesh.
- Docs: `fluid.count` is the actual count after lattice rounding; `fluid.spacing` is the spacing in
  metres. The README awaits `renderer.init()` before `isSupported()`.
- Fix: `create()` now awaits `isSupported()`, so it throws `FluidUnsupportedError` on the WebGL2
  fallback as documented (it went on before).

## 0.1.1

- README: the showcase link points to the live demo instead of the unpublished example source.

## 0.1.0

First release: real-time particle liquids for three.js `WebGPURenderer` (r187 or later), WebGPU only.

- `FluidSimulation`: position-based fluids (PBF) on the GPU, in a box tank; `isSupported(renderer)`,
  `create(renderer, { count, box })`, `step(dt)`, `reset()`. Runs as TSL compute through three.js's own
  `renderer.compute()`; the default path uses public three.js API only.
- Colliders: `addSphereCollider`, `addBoxCollider` (up to 16), and your own TSL functions:
  `addForce((position, velocity, time) => acceleration)` and `addSdfCollider((position, time) => distance)`.
- `FluidSurface`: the water as a three.js `Mesh` (screen-space mesh surface), lit and shadowed by your scene.
  Restyle it with TSL: `look((inputs, material) => …)`, `setMaterial(material, look?)`, `setAbsorption(r, g, b)`.
- `FluidFoam`: foam and spray sprites, with their own `look()` hook.
- `FluidCaustics`: photon-splat caustics on the tank floor and walls; `caustics.factor(positionWorld)` is a
  TSL node any of your materials can multiply its colour by.
- `FluidQuality`: steps quality down (foam, resolution) when frames run long.
- Shipped as one ES module with type declarations; `three` is a peer dependency, never bundled. MIT licence.

Known limitations: the water's outline shows small stair-steps (mesh cell size); settled water keeps faint
ripples; no WebGL2 fallback.
