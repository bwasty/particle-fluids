# particle-fluids for three.js ![version](https://img.shields.io/badge/version-0.1.0-blue.svg?style=flat) ![three.js](https://img.shields.io/badge/three.js-WebGPURenderer%20r187%2B-blue.svg?style=flat) ![WebGPU](https://img.shields.io/badge/WebGPU-only-lightgrey.svg?style=flat)

Real-time particle liquids for three.js `WebGPURenderer`: a position-based fluid simulated on the GPU,
drawn into your own scene as a lit three.js mesh, with foam and caustics. Everything runs in TSL through
three.js's public API.

**Demo:** https://bwasty.github.io/particle-fluids/three/ (needs a WebGPU browser; try `?look=glow`,
`?look=slime`, `?vortex=1`)

<a href="https://bwasty.github.io/particle-fluids/three/"><img width="600" alt="Water in a tiled tank with a stone ball, rendered with the library" src="https://raw.githubusercontent.com/bwasty/particle-fluids/master/three/docs/look-water.jpg"></a>

## Install

Releases are git tags on this repository ([changelog](https://github.com/bwasty/particle-fluids/blob/three-dist/CHANGELOG.md),
[all releases](https://github.com/bwasty/particle-fluids/tags)). The tag holds the built package, so npm
installs it directly:

```bash
npm install three github:bwasty/particle-fluids#three-v0.1.0
```

or in `package.json`: `"particle-fluids-three": "github:bwasty/particle-fluids#three-v0.1.0"`.
`three` (r187 or later) is a peer dependency. Without a bundler, use an import map:

```html
<script type="importmap">{ "imports": {
  "three/webgpu": "https://cdn.jsdelivr.net/npm/three@0.187.0/build/three.webgpu.js",
  "three/tsl": "https://cdn.jsdelivr.net/npm/three@0.187.0/build/three.tsl.js",
  "particle-fluids-three": "https://cdn.jsdelivr.net/gh/bwasty/particle-fluids@three-v0.1.0/dist/index.js"
} }</script>
```

## Quick start

```ts
import * as THREE from 'three/webgpu';
import { positionWorld } from 'three/tsl';
import { FluidSimulation, FluidSurface, FluidFoam, FluidCaustics } from 'particle-fluids-three';

const renderer = new THREE.WebGPURenderer({ antialias: true });
await renderer.init();
if (!(await FluidSimulation.isSupported(renderer))) { /* WebGL2 fallback: show something else */ }

// a 2 x 1.4 x 1 m tank (metres, y up); tank space spans [0, box]
const fluid = await FluidSimulation.create(renderer, { count: 32768, box: [2, 1.4, 1] });
const water = new FluidSurface(renderer, fluid);      // a THREE.Mesh: add it to your scene
const foam = new FluidFoam(fluid, water);
const caustics = new FluidCaustics(renderer, fluid, [0.4, 0.8, 0.35]); // light direction
scene.add(water, foam);

floorMaterial.colorNode = baseColor.mul(caustics.factor(positionWorld)); // caustics on your own floor
fluid.addSphereCollider(ballMesh, 0.2);               // any Object3D you move; the water follows

renderer.setAnimationLoop(() => {
  fluid.step(1 / 60);
  caustics.update();
  renderer.render(scene, camera);
});
```

The [demo](https://bwasty.github.io/particle-fluids/three/) is the full showcase (scene, panel, presets).
The library's TypeScript source will be published here with the thesis; the release holds the built ES module
with type declarations.

## Custom looks

The water is a three.js mesh with a node material, so you restyle it with TSL. The surface gives
you per-vertex inputs: `thickness` (metres of water through the pixel, times `thicknessScale`),
`thicknessRaw`, `normalView` and `positionTank`.

Tint the water and cap how dark deep water gets (a thickness remap):

```ts
import { color } from 'three/tsl';

water.setAbsorption(5, 1.1, 2.6); // per metre (r, g, b): a green sea
water.look((i, m) => {
  m.colorNode = color(0.8, 1.0, 0.92);
  m.thicknessNode = i.thickness.min(0.35);
});
```

Make thin water glow, pulsing over time:

```ts
import { color, float, smoothstep, uniform } from 'three/tsl';

const time = uniform(0); // set time.value each frame
water.look((i, m) => {
  const thin = float(1).sub(smoothstep(0, 0.45, i.thicknessRaw)).pow(1.5);
  m.emissiveNode = color(0.1, 0.85, 1).mul(thin.mul(time.mul(2).sin().mul(0.25).add(0.75)));
});
foam.look((i, m) => { m.opacityNode = i.amount.mul(i.falloff).mul(i.visibility).mul(0.8); });
```

Swap in your own material, with its own look (slime: opaque where deep, so the floor seen through it
doesn't break up into patches; translucent at the thin rim; brighter at grazing angles):

```ts
const slime = new THREE.MeshPhysicalNodeMaterial({ transmission: 1, ior: 1.1, roughness: 0.18, clearcoat: 1, transparent: true, depthWrite: false });
water.setMaterial(slime, (i, m) => {
  const deep = smoothstep(0.02, 0.25, i.thicknessRaw);
  const fresnel = pow(float(1).sub(abs(i.normalView.z)), 2);
  m.colorNode = mix(mix(color(0.6, 0.95, 0.15), color(0.03, 0.16, 0.01), deep), color(0.35, 0.7, 0.08), fresnel.mul(0.5));
  m.transmissionNode = float(1).sub(deep);
  m.thicknessNode = i.thicknessRaw.min(0.05);
});
```

Rules:
- The library owns `positionNode` and `normalNode`. It sets `thicknessNode` before your look runs, so you may replace it.
- A look runs again when the mesh is reallocated (a resize can grow it). Build your nodes inside it rather than keeping them.
- `foam.look()` with no argument restores the default foam; `water.setMaterial(m)` with no look clears the look.
- Caustics work in any of your own materials: multiply a receiver's colour by `caustics.factor(positionWorld, 'floor')`.

The demo's `look` menu (or `?look=water|tinted|glow|slime`) shows these presets.

## Forces and colliders in TSL

```ts
import { vec2, vec3 } from 'three/tsl';

// a whirlpool around the tank's centre: acceleration in m/s², tank space (metres)
fluid.addForce((position, velocity, time) => {
  const r = position.sub(vec3(1, 0, 0.5));
  return vec3(r.z.negate(), 0, r.x).mul(3);
});
// a swaying post: signed distance in metres; particles inside are pushed out
fluid.addSdfCollider((position, time) =>
  position.xz.sub(vec2(time.sin().mul(0.3).add(1), 0.5)).length().sub(0.08));
```

Adding or removing one recompiles the solver, so do it on setup or on a toggle, not every frame.

## Requirements and limits

- three.js `WebGPURenderer`, r187 or later, on WebGPU. No WebGL2 fallback: check `FluidSimulation.isSupported()`.
- 16k–64k particles is the useful range; 32k runs a frame in about 10 ms on an Apple-silicon laptop.
- Known: small stair-steps along the water's outline; settled water keeps faint ripples.

## Changelog and licence

See [CHANGELOG.md](https://github.com/bwasty/particle-fluids/blob/three-dist/CHANGELOG.md).
Licence: [MIT](https://github.com/bwasty/particle-fluids/blob/master/three/LICENSE).

## Background

Grew out of a 2012 master's thesis on rendering liquids from particles, revived in 2026 with WebGPU:
https://bwasty.github.io/particle-fluids/
