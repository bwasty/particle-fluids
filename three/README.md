# particle-fluids for three.js ![status](https://img.shields.io/badge/status-in%20development-orange.svg?style=flat) ![three.js](https://img.shields.io/badge/three.js-WebGPURenderer-blue.svg?style=flat) ![WebGPU](https://img.shields.io/badge/WebGPU-only-lightgrey.svg?style=flat)

Real-time particle liquids for [three.js](https://threejs.org) `WebGPURenderer`: the practical subset of
the [particle-fluids](https://bwasty.github.io/particle-fluids/) WebGPU revival, packaged as a library.
Position-based fluids simulated in WGSL compute shaders, rendered into your own three.js scene.

**Current state:** early draft, code not yet published here (the [demo](https://bwasty.github.io/particle-fluids/three/) is). The simulation runs on three.js's own
GPU device inside an ordinary three.js scene (lit, with shadows), with the screen-space mesh surface, colliders, foam and caustics ported. Not yet
tuned for release. The source will appear in this folder once the licence is settled.

Target look, from the standalone demo (screen-space mesh surface, caustics, foam):<br>
<img width="600" alt="Water in a glass tank, rendered from particles" src="https://bwasty.github.io/particle-fluids/talk/hero.jpg"><br>
Library demo (water in an ordinary three.js scene, a ball to drag): https://bwasty.github.io/particle-fluids/three/<br>
Standalone demo: https://bwasty.github.io/particle-fluids/demo.html (both need a WebGPU browser)

## Planned for version 1

- **Simulation:** position-based fluids (Macklin & Müller 2013), about 32k particles by default inside a
  real scene, 63k for water on its own (Steam Deck: 90 fps).
- **Surface:** screen-space mesh as an ordinary three.js object, so it sorts against your scene's depth.
- **Effects:** photon-splat caustics, foam.
- **Colliders** that follow scene objects, a box or tank bound, emitters (fountains).
- **Automatic quality:** steps down foam, caustics and particle count when frames are missed.

Not planned: a WebGL2 fallback. On three.js's WebGL2 backend the library reports itself unsupported
and draws no water, so your app can show something else.

## Usage (draft API, may change)

```ts
import * as THREE from 'three/webgpu';
import { FluidSimulation, FluidSpheres } from 'particle-fluids-three';

const renderer = new THREE.WebGPURenderer();
if (await FluidSimulation.isSupported(renderer)) {
  const fluid = await FluidSimulation.create(renderer, { count: 32768, box: [2, 1.4, 1] });
  scene.add(new FluidSpheres(fluid));
  renderer.setAnimationLoop(() => {
    fluid.step(1 / 60);
    renderer.render(scene, camera);
  });
}
```

## Background

The method comparison behind the choices above (four solvers, six surface methods, measured on a
Steam Deck and an M1 Mac) is in the [thesis PDF](https://bwasty.github.io/particle-fluids/thesis.pdf).
The original 2012 C++/OGRE implementation is in the root of this repository.
