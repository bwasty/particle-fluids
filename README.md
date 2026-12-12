# particle-fluids for three.js ![version](https://img.shields.io/badge/version-0.4.0-blue.svg?style=flat) ![three.js](https://img.shields.io/badge/three.js-WebGPURenderer%20r187%2B-blue.svg?style=flat) ![WebGPU](https://img.shields.io/badge/WebGPU-only-lightgrey.svg?style=flat)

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
npm install three github:bwasty/particle-fluids#three-v0.4.0
```

or in `package.json`: `"particle-fluids-three": "github:bwasty/particle-fluids#three-v0.4.0"`.
`three` (r187 or later) is a peer dependency. Without a bundler, use an import map:

```html
<script type="importmap">{ "imports": {
  "three/webgpu": "https://cdn.jsdelivr.net/npm/three@0.187.0/build/three.webgpu.js",
  "three/tsl": "https://cdn.jsdelivr.net/npm/three@0.187.0/build/three.tsl.js",
  "particle-fluids-three": "https://cdn.jsdelivr.net/gh/bwasty/particle-fluids@three-v0.4.0/dist/index.js"
} }</script>
```

## Quick start

```ts
import * as THREE from 'three/webgpu';
import { positionWorld } from 'three/tsl';
import { FluidSimulation, FluidSurface, FluidFoam, FluidSpray, FluidCaustics } from 'particle-fluids-three';

const renderer = new THREE.WebGPURenderer({ antialias: true });
await renderer.init(); // first: isSupported() and create() look at the initialised backend
if (!(await FluidSimulation.isSupported(renderer))) { /* WebGL2 fallback: show something else */ }

// a 2 x 1.4 x 1 m tank (metres, y up); tank space spans [0, box]. create() is async.
const fluid = await FluidSimulation.create(renderer, { count: 32768, box: [2, 1.4, 1] });
// fluid.count is the actual count (the nearest lattice, e.g. 31,450); fluid.spacing the particle
// spacing in metres (here about 2.9 cm)
const water = new FluidSurface(renderer, fluid);      // a THREE.Mesh: add it to your scene
const foam = new FluidFoam(fluid, water);
const spray = new FluidSpray(fluid, water);            // fine droplets thrown off splashes
const caustics = new FluidCaustics(renderer, fluid, [0.4, 0.8, 0.35]); // towards the light, tank space
caustics.followLight(sunLight);  // direction only (position − target); or setLightDirection(v) any frame
scene.add(water, foam, spray);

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

Shallow water: the default colour is tuned for a tank about 0.4 m deep, so a few centimetres of water
over a pale floor look almost clear. Set the depth that should get the full colour:

```ts
water.setColorDepth(0.16);        // 16 cm of water is fully blue; absorption = hue / depth per metre
water.setAbsorption(28, 10, 5.6); // the same, in physical units: per metre of thickness (r, g, b)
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

A pump (a jet) is built in. Its fields are uniforms, so change them any frame:

```ts
const jet = fluid.addJet({ position: [0.8, 0, 0.8], direction: [0, 1, 0], radius: 0.07, length: 0.2, speed: 3 });
jet.speed.value = 4; // m/s along direction, inside the jet's cylinder
jet.remove();
```

## Round tanks

Give the radius and let the library size the box and the starting water:

```ts
const fluid = await FluidSimulation.create(renderer, {
  count: 32768, shape: { cylinder: { radius: 1, height: 1.6, depth: 0.25 } }, // metres; depth: starting water
});
const tank = fluid.centeredFrame();        // origin at the middle of the tank floor
tank.position.set(0, 0.32, 0);             // put the basin floor's centre where it belongs
scene.add(tank);
fluid.frame!.add(water, foam);             // the surface and foam go into the inner frame
```

The box is `2 × radius + 2 cm` wide and `height` tall (default `2 × radius`); without `blocks` the
water starts `depth` deep (default `0.3 × height`). The library adds the round wall as an SDF
collider and trims the starting water to the disc.

`centeredFrame()` only moves the origin of the scene object. Forces, SDF colliders and jets still
take tank space, which starts at a corner; `fluid.center` is the middle of the floor there, e.g.
`fluid.addJet({ position: fluid.center, ... })`.

The older form still works: `shape: 'cylinder'` with your own `box` and `blocks` (radius
`min(box.x, box.z) / 2`, centred in the box). For any other container, add its SDF with
`addSdfCollider` and pass the same shape as `fillMask: (x, y, z) => inside` (tank space).

Particle count: with a shape or a mask the library takes the smallest lattice at or above `count` and
thins its top layer evenly, so `fluid.count` equals `count` exactly. (A plain box fill without a shape
or mask still uses the nearest whole lattice, e.g. 31,450 for 32,768.)

## Spray, calm water and the waterline

- `FluidSpray`: isolated particles (density ratio below 0.3) as small soft droplets, as in the
  standalone app. Tune `spray.size`, `spray.opacity`, `spray.color` (uniforms; set `.value`).
- Calm water: the default water eases nearly flat normals (within `water.material.calm.value`
  degrees of up, default 10) to straight up, so settled water stops bending the floor in faint bands.
  Steeper waves are untouched; 0 turns it off.
- `caustics.calm.value` (off by default): fades caustics weaker than this relative change (e.g. 0.3),
  for scenes where settled water's faint caustic bands distract. A slow slosh focuses more strongly
  than that and stays.
- Waterlines: where water passes in front of other water or an object (a ball's waterline, a wave
  over the surface behind it) the mesh is cut at the exact depth jump instead of whole 4 px cells.
  `water.ssm.innerSilhouettes = false` restores the 0.3 mesh.

## Several cameras

The surface's screen-space passes run in `onBeforeRender`, once per camera that draws it. By
default every camera runs them except CubeCamera faces (reflection or light probes), which draw the
last mesh as it is. If you render the scene from other cameras too (a minimap, a mirror, a portal),
name the one that runs the passes: `water.cameras = [camera]`.

## Timing

The demo times the parts with A/B runs, so you can do the same in your app:
- `?water=physical` / `?water=flat` (a constant-colour material) against the default water: the
  difference is the water material's own cost.
- `?surface=0` hides the surface and foam: the difference is the screen-space passes and the material.
- `?caus=0`, `?foam=0`, `?spray=0`: caustics, foam and spray.

The GPU totals come from three.js: create the renderer with `trackTimestamp: true` and read
`await renderer.resolveTimestampsAsync('render')` and `('compute')` each frame. The simulation is
compute; the surface passes are both; the water material is render.

## Requirements and limits

- three.js `WebGPURenderer`, r187 or later, on WebGPU. No WebGL2 fallback: `await renderer.init()`, then check `await FluidSimulation.isSupported(renderer)`. `create()` throws `FluidUnsupportedError` otherwise.
- The library never calls `renderer.compileAsync()`. If your app does (e.g. to precompile a scene), don't
  call `render()` while it awaits: in three.js r187 that fails with "Cannot destructure property
  'object' of 'renderList[i]'", not only when compiles overlap. Pause your loop until it resolves.
- Caustics need a light above the horizon; a light from below warns once and turns them off until it rises.
- 16k–64k particles is the useful range; 32k runs a frame in about 10 ms on an Apple-silicon laptop.
- Known: a waterline can still show small notches where cells meet at a diagonal depth jump; settled water sloshes slowly for a long time after a big splash (real motion, not noise), and its caustics show it.

## Changelog and licence

See [CHANGELOG.md](https://github.com/bwasty/particle-fluids/blob/three-dist/CHANGELOG.md).
Licence: [MIT](https://github.com/bwasty/particle-fluids/blob/master/three/LICENSE).

## Background

Grew out of a 2012 master's thesis on rendering liquids from particles, revived in 2026 with WebGPU:
https://bwasty.github.io/particle-fluids/
