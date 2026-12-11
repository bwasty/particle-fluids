# Changelog

All notable changes to `particle-fluids-three`. Versions are git tags `three-v<version>` on
https://github.com/bwasty/particle-fluids (branch `three-dist` holds the built packages).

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
