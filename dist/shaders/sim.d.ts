export declare const WG = 128;
/** three.js library: colliders per simulation (sim.ts, writeParams) */
export declare const MAX_COLLIDERS = 16;
export declare const PARAMS_WGSL = "\nstruct Params {\n  boxSize: vec3f, h: f32,\n  gravity: vec3f, dt: f32,\n  mouse: vec3f, mouseRadius: f32,\n  mouseVel: vec3f, mouseStrength: f32,\n  gridDim: vec3u, numParticles: u32,\n  rho0: f32, eps: f32, scorrK: f32, xsph: f32,\n  poly6: f32, spikyGrad: f32, wDeltaQ: f32, margin: f32,\n  numCells: u32, vmax: f32, maxDp: f32, cell: f32,\n  omega: f32, vort: f32, pumpTop: f32, pad3: f32,\n  obstacle: vec4f, // sphere centre, radius (0 = none)\n  pump: vec4f, // x, z, radius, upward speed (0 = off)\n  // three.js library: colliders that follow scene objects (tank space). Per collider three vec4:\n  // a = centre, kind (1 sphere, 2 box); b = radius or half extents; c = rotation quaternion (box)\n  numColliders: vec4u,\n  colliders: array<vec4f, 48>,\n}\n@group(0) @binding(0) var<uniform> params: Params;\n\nfn cellCoord(p: vec3f) -> vec3i {\n  return clamp(vec3i(floor(p / params.cell)), vec3i(0), vec3i(params.gridDim) - vec3i(1));\n}\nfn cellIndex(c: vec3i) -> u32 {\n  return u32(c.x) + params.gridDim.x * (u32(c.y) + params.gridDim.y * u32(c.z));\n}\n// poly6 kernel, taking r^2\nfn Wpoly6(r2: f32) -> f32 {\n  let x = params.h * params.h - r2;\n  return params.poly6 * x * x * x;\n}\nfn hash(x: u32) -> u32 {\n  var v = x * 747796405u + 2891336453u;\n  v = ((v >> ((v >> 28u) + 4u)) ^ v) * 277803737u;\n  return (v >> 22u) ^ v;\n}\nfn hash3(x: u32) -> vec3f {\n  let a = hash(x); let b = hash(a); let c = hash(b);\n  return vec3f(f32(a), f32(b), f32(c)) / 4294967295.0 * 2.0 - 1.0;\n}\n// spiky kernel gradient, taking rv = pi - pj and r = |rv|. Coincident particles (e.g. two that\n// were both projected onto the same wall corner) get an antisymmetric pseudo-random direction:\n// with a zero gradient they could never separate again, and piles of them grow without bound.\nfn gradSpiky(rv: vec3f, r: f32, i: u32, j: u32) -> vec3f {\n  let x = params.h - r;\n  if (r < 1e-5 * params.h) {\n    let u = normalize(hash3(hash(min(i, j)) ^ max(i, j)) + vec3f(1e-3));\n    return (-params.spikyGrad * params.h * params.h) * select(-u, u, i < j);\n  }\n  return (-params.spikyGrad * x * x / r) * rv;\n}\n// Keep particles inside the tank. The per-particle jitter (up to a quarter spacing) stops\n// particles pushed into a wall or corner from landing on exactly the same point.\nfn clampBox(p: vec3f, i: u32) -> vec3f {\n  let m = vec3f(params.margin) + (hash3(i ^ 0x9e3779b9u) * 0.5 + 0.5) * (0.5 * params.margin);\n  var q = clamp(p, m, params.boxSize - m);\n  // static sphere obstacle: project out to its surface plus the margin\n  let r = params.obstacle.w;\n  if (r > 0.0) {\n    let o = q - params.obstacle.xyz;\n    let l = length(o);\n    let rr = r + m.x;\n    if (l < rr) { q = params.obstacle.xyz + select(vec3f(0.0, 1.0, 0.0), o / l, l > 1e-6) * rr; }\n  }\n  for (var k = 0u; k < params.numColliders.x; k++) { q = collide(q, k, m.x); }\n  return q;\n}\nfn qrot(q: vec4f, v: vec3f) -> vec3f { let t = 2.0 * cross(q.xyz, v); return v + q.w * t + cross(q.xyz, t); }\n// project p out of collider k (plus the wall margin)\nfn collide(p: vec3f, k: u32, m: f32) -> vec3f {\n  let a = params.colliders[3u * k]; let b = params.colliders[3u * k + 1u]; let rq = params.colliders[3u * k + 2u];\n  if (a.w == 1.0) {\n    let o = p - a.xyz; let l = length(o); let rr = b.x + m;\n    if (l < rr) { return a.xyz + select(vec3f(0.0, 1.0, 0.0), o / l, l > 1e-6) * rr; }\n    return p;\n  }\n  // box: in its frame, push out through the face of least penetration\n  let ql = qrot(vec4f(-rq.xyz, rq.w), p - a.xyz);\n  let he = b.xyz + vec3f(m);\n  let pen = he - abs(ql);\n  if (any(pen <= vec3f(0.0))) { return p; }\n  var o = ql;\n  if (pen.x <= pen.y && pen.x <= pen.z) { o.x = select(-he.x, he.x, ql.x >= 0.0); }\n  else if (pen.y <= pen.z) { o.y = select(-he.y, he.y, ql.y >= 0.0); }\n  else { o.z = select(-he.z, he.z, ql.z >= 0.0); }\n  return a.xyz + qrot(rq, o);\n}\n";
/** binding spec: "name:r" | "name:rw" | "name:atomic" (bindings start at 1; 0 is params) */
export interface Kernel {
    bindings: string[];
    limit: 'p' | 'c';
    body: string;
}
export declare const KERNELS: Record<string, Kernel>;
/** foam tuning, baked into the kernels (URL: fta=lo,hi  fke=lo,hi  fr=rate/s  fl=lifetime s) */
export declare const FOAM: {
    ta: number[];
    ke: number[];
    rate: number;
    life: number;
    debug: number;
};
export declare function kernelSource(k: Kernel): string;
export declare const SCAN_BLOCK = 1024;
export declare const SCAN_PASSES: {
    name: string;
    bindings: string[];
    limit: 'b' | 'one';
    source: string;
}[];
