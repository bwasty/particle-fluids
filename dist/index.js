import { AdditiveBlending, BufferAttribute, BufferGeometry, Color, CustomBlending, DataTexture, DepthTexture, DoubleSide, FloatType, Group, HalfFloatType, IcosahedronGeometry, InstancedBufferGeometry, LessDepth, LinearFilter, Matrix4, Mesh, MeshBasicNodeMaterial, MeshPhysicalNodeMaterial, NearestFilter, NoBlending, NodeMaterial, NormalBlending, OneFactor, OrthographicCamera, Quaternion, RedFormat, RenderTarget, Scene, Sprite, SpriteNodeMaterial, StorageBufferAttribute, StorageInstancedBufferAttribute, Vector2, Vector3, Vector4 } from "three/webgpu";
import * as TSL from "three/tsl";
import { Discard as Discard$1, Fn as Fn$4, If as If$4, cameraPosition as cameraPosition$1, cameraViewMatrix as cameraViewMatrix$1, clamp as clamp$4, float as float$5, instanceIndex as instanceIndex$2, max as max$4, mix as mix$3, modelViewMatrix, modelWorldMatrixInverse, positionLocal, screenUV as screenUV$1, smoothstep as smoothstep$1, sqrt as sqrt$2, storage as storage$4, texture, uniform as uniform$5, uv, vec2 as vec2$4, vec3 as vec3$5, vec4 as vec4$5, vertexIndex } from "three/tsl";
var PARAMS_WGSL = `
struct Params {
  boxSize: vec3f, h: f32,
  gravity: vec3f, dt: f32,
  mouse: vec3f, mouseRadius: f32,
  mouseVel: vec3f, mouseStrength: f32,
  gridDim: vec3u, numParticles: u32,
  rho0: f32, eps: f32, scorrK: f32, xsph: f32,
  poly6: f32, spikyGrad: f32, wDeltaQ: f32, margin: f32,
  numCells: u32, vmax: f32, maxDp: f32, cell: f32,
  omega: f32, vort: f32, pumpTop: f32, pad3: f32,
  obstacle: vec4f, // sphere centre, radius (0 = none)
  pump: vec4f, // x, z, radius, upward speed (0 = off)
  // three.js library: colliders that follow scene objects (tank space). Per collider three vec4:
  // a = centre, kind (1 sphere, 2 box); b = radius or half extents; c = rotation quaternion (box)
  numColliders: vec4u,
  colliders: array<vec4f, 48>,
}
@group(0) @binding(0) var<uniform> params: Params;

fn cellCoord(p: vec3f) -> vec3i {
  return clamp(vec3i(floor(p / params.cell)), vec3i(0), vec3i(params.gridDim) - vec3i(1));
}
fn cellIndex(c: vec3i) -> u32 {
  return u32(c.x) + params.gridDim.x * (u32(c.y) + params.gridDim.y * u32(c.z));
}
// poly6 kernel, taking r^2
fn Wpoly6(r2: f32) -> f32 {
  let x = params.h * params.h - r2;
  return params.poly6 * x * x * x;
}
fn hash(x: u32) -> u32 {
  var v = x * 747796405u + 2891336453u;
  v = ((v >> ((v >> 28u) + 4u)) ^ v) * 277803737u;
  return (v >> 22u) ^ v;
}
fn hash3(x: u32) -> vec3f {
  let a = hash(x); let b = hash(a); let c = hash(b);
  return vec3f(f32(a), f32(b), f32(c)) / 4294967295.0 * 2.0 - 1.0;
}
// spiky kernel gradient, taking rv = pi - pj and r = |rv|. Coincident particles (e.g. two that
// were both projected onto the same wall corner) get an antisymmetric pseudo-random direction:
// with a zero gradient they could never separate again, and piles of them grow without bound.
fn gradSpiky(rv: vec3f, r: f32, i: u32, j: u32) -> vec3f {
  let x = params.h - r;
  if (r < 1e-5 * params.h) {
    let u = normalize(hash3(hash(min(i, j)) ^ max(i, j)) + vec3f(1e-3));
    return (-params.spikyGrad * params.h * params.h) * select(-u, u, i < j);
  }
  return (-params.spikyGrad * x * x / r) * rv;
}
// Keep particles inside the tank. The per-particle jitter (up to a quarter spacing) stops
// particles pushed into a wall or corner from landing on exactly the same point.
fn clampBox(p: vec3f, i: u32) -> vec3f {
  let m = vec3f(params.margin) + (hash3(i ^ 0x9e3779b9u) * 0.5 + 0.5) * (0.5 * params.margin);
  var q = clamp(p, m, params.boxSize - m);
  // static sphere obstacle: project out to its surface plus the margin
  let r = params.obstacle.w;
  if (r > 0.0) {
    let o = q - params.obstacle.xyz;
    let l = length(o);
    let rr = r + m.x;
    if (l < rr) { q = params.obstacle.xyz + select(vec3f(0.0, 1.0, 0.0), o / l, l > 1e-6) * rr; }
  }
  for (var k = 0u; k < params.numColliders.x; k++) { q = collide(q, k, m.x); }
  return q;
}
fn qrot(q: vec4f, v: vec3f) -> vec3f { let t = 2.0 * cross(q.xyz, v); return v + q.w * t + cross(q.xyz, t); }
// project p out of collider k (plus the wall margin)
fn collide(p: vec3f, k: u32, m: f32) -> vec3f {
  let a = params.colliders[3u * k]; let b = params.colliders[3u * k + 1u]; let rq = params.colliders[3u * k + 2u];
  if (a.w == 1.0) {
    let o = p - a.xyz; let l = length(o); let rr = b.x + m;
    if (l < rr) { return a.xyz + select(vec3f(0.0, 1.0, 0.0), o / l, l > 1e-6) * rr; }
    return p;
  }
  // box: in its frame, push out through the face of least penetration
  let ql = qrot(vec4f(-rq.xyz, rq.w), p - a.xyz);
  let he = b.xyz + vec3f(m);
  let pen = he - abs(ql);
  if (any(pen <= vec3f(0.0))) { return p; }
  var o = ql;
  if (pen.x <= pen.y && pen.x <= pen.z) { o.x = select(-he.x, he.x, ql.x >= 0.0); }
  else if (pen.y <= pen.z) { o.y = select(-he.y, he.y, ql.y >= 0.0); }
  else { o.z = select(-he.z, he.z, ql.z >= 0.0); }
  return a.xyz + qrot(rq, o);
}
`;
var TYPES = {
	pos: "array<vec4f>",
	vel: "array<vec4f>",
	pred: "array<vec4f>",
	posS: "array<vec4f>",
	velS: "array<vec4f>",
	predS: "array<vec4f>",
	predL: "array<vec4f>",
	foam: "array<f32>",
	foamS: "array<f32>",
	cellRank: "array<vec2u>",
	cellStart: "array<u32>",
	cellCount: "array<u32>",
	blockSum: "array<u32>",
	blockOff: "array<u32>",
	aniso: "array<vec4f>"
};
/**
* Iterate over the neighbouring grid cells; `j` is the sorted neighbour index. Cells are numbered
* x-fastest and particles are sorted by cell, so the three cells of each x-row are one contiguous
* range of particles ("Strips"): 9 ranges instead of 27 cells.
*/
var neighbors = (pi, body) => `
  {
    let ci = cellCoord(${pi});
    let rc = i32(round(params.h / params.cell));
    let x0 = max(ci.x - rc, 0);
    let x1 = min(ci.x + rc, i32(params.gridDim.x) - 1);
    for (var dz = -rc; dz <= rc; dz++) {
    for (var dy = -rc; dy <= rc; dy++) {
      let cy = ci.y + dy;
      let cz = ci.z + dz;
      if (cy < 0 || cz < 0 || cy >= i32(params.gridDim.y) || cz >= i32(params.gridDim.z)) { continue; }
      let first = cellIndex(vec3i(x0, cy, cz));
      let last = cellIndex(vec3i(x1, cy, cz));
      let start = cellStart[first];
      let end = cellStart[last] + cellCount[last];
      for (var j = start; j < end; j++) {
        ${body}
      }
    }}
  }`;
var KERNELS = {
	predict: {
		bindings: [
			"pos:r",
			"vel:rw",
			"pred:rw"
		],
		limit: "p",
		body: `
    let x = pos[i].xyz;
    var v = vel[i].xyz + params.gravity * params.dt;
    if (params.mouseStrength > 0.0) {
      let d = distance(x, params.mouse);
      if (d < params.mouseRadius) {
        let w = 1.0 - d / params.mouseRadius;
        v = mix(v, params.mouseVel, clamp(w * w * params.mouseStrength, 0.0, 1.0));
      }
    }
    // fountain pump: a nozzle in the floor drives the water in it upwards
    if (params.pump.w > 0.0 && x.y < params.pumpTop && distance(x.xz, params.pump.xy) < params.pump.z) {
      v = vec3f(v.x * 0.8, max(v.y, params.pump.w), v.z * 0.8);
    }
    let s = length(v);
    if (s > params.vmax) { v *= params.vmax / s; }
    vel[i] = vec4f(v, vel[i].w); // w: |vorticity| of the last substep
    pred[i] = vec4f(clampBox(x + v * params.dt, i), 0.0);`
	},
	clear: {
		bindings: ["cellCount:atomic"],
		limit: "c",
		body: `atomicStore(&cellCount[i], 0u);`
	},
	count: {
		bindings: [
			"pred:r",
			"cellRank:rw",
			"cellCount:atomic"
		],
		limit: "p",
		body: `
    let c = cellIndex(cellCoord(pred[i].xyz));
    cellRank[i] = vec2u(c, atomicAdd(&cellCount[c], 1u));`
	},
	scatter: {
		bindings: [
			"pos:r",
			"vel:r",
			"pred:r",
			"cellRank:r",
			"cellStart:r",
			"posS:rw",
			"velS:rw",
			"predS:rw"
		],
		limit: "p",
		body: `
    let cr = cellRank[i];
    let j = cellStart[cr.x] + cr.y;
    posS[j] = pos[i];
    velS[j] = vel[i];
    predS[j] = pred[i];`
	},
	scatterFoam: {
		bindings: [
			"foam:r",
			"cellRank:r",
			"cellStart:r",
			"foamS:rw"
		],
		limit: "p",
		body: `
    let cr = cellRank[i];
    foamS[cellStart[cr.x] + cr.y] = foam[i];`
	},
	lambda: {
		bindings: [
			"predS:r",
			"cellStart:r",
			"cellCount:r",
			"predL:rw"
		],
		limit: "p",
		body: `
    let pi = predS[i].xyz;
    let h2 = params.h * params.h;
    var rho = 0.0;
    var gsum = vec3f(0.0);
    var gsq = 0.0;
    ${neighbors("pi", `
        let rv = pi - predS[j].xyz;
        let r2 = dot(rv, rv);
        if (r2 < h2) {
          rho += Wpoly6(r2);
          if (j != i) {
            let g = gradSpiky(rv, sqrt(r2), i, j) / params.rho0;
            gsum += g;
            gsq += dot(g, g);
          }
        }`)}
    let C = max(rho / params.rho0 - 1.0, 0.0);
    predL[i] = vec4f(pi, -C / (gsq + dot(gsum, gsum) + params.eps));`
	},
	delta: {
		bindings: [
			"predL:r",
			"cellStart:r",
			"cellCount:r",
			"predS:rw"
		],
		limit: "p",
		body: `
    let own = predL[i];
    let pi = own.xyz;
    let li = own.w;
    let h2 = params.h * params.h;
    var d = vec3f(0.0);
    ${neighbors("pi", `
        if (j != i) {
          let pj = predL[j];
          let rv = pi - pj.xyz;
          let r2 = dot(rv, rv);
          if (r2 < h2) {
            let w = Wpoly6(r2) / params.wDeltaQ;
            let w2 = w * w;
            let scorr = -params.scorrK * w2 * w2;
            d += (li + pj.w + scorr) * gradSpiky(rv, sqrt(r2), i, j);
          }
        }`)}
    // Limit each correction: one huge step (a deep collision, a dense clump) otherwise launches
    // particles across the tank.
    d *= params.omega / params.rho0; // ω > 1: over-relaxation (converges faster per iteration)
    let l = length(d);
    if (l > params.maxDp) { d *= params.maxDp / l; }
    predS[i] = vec4f(clampBox(pi + d, i), 0.0);`
	},
	velUpdate: {
		bindings: [
			"posS:r",
			"predS:r",
			"velS:rw"
		],
		limit: "p",
		body: `
    velS[i] = vec4f((predS[i].xyz - posS[i].xyz) / params.dt, velS[i].w);`
	},
	final: {
		bindings: [
			"predS:r",
			"velS:r",
			"cellStart:r",
			"cellCount:r",
			"foamS:r",
			"pos:rw",
			"vel:rw",
			"foam:rw"
		],
		limit: "p",
		body: `
    // Also vorticity confinement (Fedkiw et al. 2001, as in Macklin & Müller 2013) in the same
    // neighbour loop: the curl w_i from the current velocities, and the gradient of |w| from the
    // previous substep's |curl| (carried through the sort in vel.w), so no extra pass is needed.
    let pi = predS[i].xyz;
    let vi = velS[i].xyz;
    let h2 = params.h * params.h;
    let wPrev = velS[i].w;
    var acc = vec3f(0.0);
    var w = vec3f(0.0);
    var eta = vec3f(0.0);
    var rho = Wpoly6(0.0);
    // only fast particles can make foam (the kinetic-energy gate below): the rest skip the sum
    let foamy = 0.5 * dot(vi, vi) > FOAM_KE.x || FOAM_DEBUG == 1;
    var trapped = 0.0; // Ihmsen et al. 2012: trapped-air potential, sum of |v_ij| (1 - v̂_ij·x̂_ij) W
    ${neighbors("pi", `
        if (j != i) {
          let rv = pi - predS[j].xyz;
          let r2 = dot(rv, rv);
          if (r2 < h2) {
            let vij = velS[j].xyz - vi;
            let wp = Wpoly6(r2);
            acc += vij * wp;
            rho += wp;
            let vl = length(vij);
            if (foamy && vl > 1e-6) {
              let r = sqrt(r2);
              trapped += vl * (1.0 - dot(-vij / vl, rv / max(r, 1e-6))) * (1.0 - r / params.h);
            }
            if (params.vort > 0.0) {
              let g = gradSpiky(rv, sqrt(r2), i, j);
              w += cross(g, vij);
              eta += (velS[j].w - wPrev) * g;
            }
          }
        }`)}
    w /= params.rho0;
    var v = vi + params.xsph * acc / params.rho0;
    if (params.vort > 0.0) {
      let el = length(eta);
      if (el > 1e-9) { v += params.dt * params.vort * cross(eta / el, w); }
    }
    let s = length(v);
    if (s > params.vmax) { v *= params.vmax / s; }
    vel[i] = vec4f(v, length(w));
    // foam (whitecaps): generated where air is trapped (fast water moving against its neighbours)
    // and the water itself is fast, then decays (Ihmsen et al. 2012, simplified: one scalar per
    // particle instead of separate diffuse particles)
    let ek = 0.5 * dot(v, v);
    let src = clamp((trapped - FOAM_TA.x) / (FOAM_TA.y - FOAM_TA.x), 0.0, 1.0)
            * clamp((ek - FOAM_KE.x) / (FOAM_KE.y - FOAM_KE.x), 0.0, 1.0);
    foam[i] = clamp(foamS[i] * exp(-params.dt / FOAM_LIFE) + params.dt * FOAM_RATE * src, 0.0, 1.0);
    if (FOAM_DEBUG == 1) { foam[i] = trapped; } else if (FOAM_DEBUG == 2) { foam[i] = ek; }
    pos[i] = vec4f(pi, rho / params.rho0); // w: density ratio (renderer: isolated particles = spray)`
	},
	aniso: {
		bindings: [
			"pos:r",
			"cellStart:r",
			"cellCount:r",
			"aniso:rw"
		],
		limit: "p",
		body: `
    let xi = pos[i].xyz;
    let r = params.h;
    var sw = 0.0; var sx = vec3f(0.0); var cnt = 0u;
    ${neighbors("xi", `
        let d = distance(pos[j].xyz, xi);
        if (d < r) { let q = d / r; let w = 1.0 - q * q * q; sw += w; sx += w * pos[j].xyz; cnt++; }`)}
    let xw = sx / sw;
    var C = mat3x3f(vec3f(0.0), vec3f(0.0), vec3f(0.0));
    ${neighbors("xi", `
        let d = distance(pos[j].xyz, xi);
        if (d < r) { let q = d / r; let w = 1.0 - q * q * q; let e = pos[j].xyz - xw; C += mat3x3f(e * (w * e.x), e * (w * e.y), e * (w * e.z)); }`)}
    C = C * (1.0 / sw);
    // cyclic Jacobi: A' = Rᵀ A R zeroes A[p][q] for tan 2θ = 2 a_pq / (a_qq − a_pp)
    var A = C;
    var V = mat3x3f(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), vec3f(0.0, 0.0, 1.0));
    for (var sweep = 0; sweep < 6; sweep++) {
      for (var k = 0; k < 3; k++) {
        let p = select(select(1, 0, k < 2), 0, k == 0); // pairs (0,1) (0,2) (1,2)
        let qq = select(2, 1, k == 0);
        let apq = A[qq][p];
        if (abs(apq) < 1e-14) { continue; }
        let th = 0.5 * atan2(2.0 * apq, A[qq][qq] - A[p][p]);
        let c = cos(th); let s = sin(th);
        var R = mat3x3f(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), vec3f(0.0, 0.0, 1.0));
        R[p][p] = c; R[qq][qq] = c; R[qq][p] = s; R[p][qq] = -s;
        A = transpose(R) * A * R;
        V = V * R;
      }
    }
    var G = mat3x3f(vec3f(2.0, 0.0, 0.0), vec3f(0.0, 2.0, 0.0), vec3f(0.0, 0.0, 2.0));
    var Gi = mat3x3f(vec3f(0.5, 0.0, 0.0), vec3f(0.0, 0.5, 0.0), vec3f(0.0, 0.0, 0.5));
    var detG = 8.0;
    if (cnt > 25u) {
      let ev = max(vec3f(A[0][0], A[1][1], A[2][2]), vec3f(1e-12));
      let s1 = max(max(ev.x, ev.y), ev.z);
      let sg = max(ev, vec3f(s1 / 4.0));
      let sn = sg / pow(sg.x * sg.y * sg.z, 1.0 / 3.0);
      let D = mat3x3f(vec3f(1.0 / sn.x, 0.0, 0.0), vec3f(0.0, 1.0 / sn.y, 0.0), vec3f(0.0, 0.0, 1.0 / sn.z));
      let Di = mat3x3f(vec3f(sn.x, 0.0, 0.0), vec3f(0.0, sn.y, 0.0), vec3f(0.0, 0.0, sn.z));
      G = V * D * transpose(V);
      Gi = V * Di * transpose(V);
      detG = 1.0;
    }
    let ext = vec3f(length(vec3f(Gi[0].x, Gi[1].x, Gi[2].x)), length(vec3f(Gi[0].y, Gi[1].y, Gi[2].y)), length(vec3f(Gi[0].z, Gi[1].z, Gi[2].z)));
    aniso[4u * i] = vec4f(0.1 * xi + 0.9 * xw, detG);
    aniso[4u * i + 1u] = vec4f(G[0].x, G[1].x, G[2].x, ext.x);
    aniso[4u * i + 2u] = vec4f(G[0].y, G[1].y, G[2].y, ext.y);
    aniso[4u * i + 3u] = vec4f(G[0].z, G[1].z, G[2].z, ext.z);`
	}
};
KERNELS.copyPred = {
	bindings: ["pos:r", "pred:rw"],
	limit: "p",
	body: `pred[i] = pos[i];`
};
KERNELS.anisoS = {
	...KERNELS.aniso,
	bindings: [
		"pos:r",
		"posS:r",
		"cellStart:r",
		"cellCount:r",
		"aniso:rw"
	],
	body: KERNELS.aniso.body.replaceAll("pos[j]", "posS[j]")
};
function decl(spec, binding) {
	const [name, access] = spec.split(":");
	const ty = access === "atomic" ? "array<atomic<u32>>" : TYPES[name];
	return `@group(0) @binding(${binding}) var<storage, ${access === "r" ? "read" : "read_write"}> ${name}: ${ty};`;
}
/** foam tuning, baked into the kernels (URL: fta=lo,hi  fke=lo,hi  fr=rate/s  fl=lifetime s) */
var FOAM = {
	ta: [10, 25],
	ke: [1, 4],
	rate: 8,
	life: 2,
	debug: 0
};
function kernelSource(k) {
	const decls = k.bindings.map((b, idx) => decl(b, idx + 1)).join("\n");
	const limit = k.limit === "p" ? "params.numParticles" : "params.numCells";
	return `${PARAMS_WGSL}
const FOAM_TA = vec2f(${FOAM.ta[0].toFixed(4)}, ${FOAM.ta[1].toFixed(4)});
const FOAM_KE = vec2f(${FOAM.ke[0].toFixed(4)}, ${FOAM.ke[1].toFixed(4)});
const FOAM_RATE = ${FOAM.rate.toFixed(4)};
const FOAM_LIFE = ${FOAM.life.toFixed(4)};
const FOAM_DEBUG = ${FOAM.debug | 0}; // 1: foam = trapped-air potential, 2: kinetic energy (calibration)
${decls}
@compute @workgroup_size(128)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (i >= ${limit}) { return; }
  ${k.body}
}`;
}
var SCAN_BLOCK = 1024;
var scanHead = (bindings) => `${PARAMS_WGSL}
${bindings.map((b, i) => decl(b, i + 1)).join("\n")}
var<workgroup> part: array<u32, 256>;`;
var SCAN256 = `
  for (var off = 1u; off < 256u; off = off << 1u) {
    var v = 0u;
    if (t >= off) { v = part[t - off]; }
    workgroupBarrier();
    part[t] += v;
    workgroupBarrier();
  }`;
var SCAN_PASSES = [
	{
		name: "scanReduce",
		bindings: ["cellCount:r", "blockSum:rw"],
		limit: "b",
		source: ""
	},
	{
		name: "scanBlocks",
		bindings: ["blockSum:r", "blockOff:rw"],
		limit: "one",
		source: ""
	},
	{
		name: "scanApply",
		bindings: [
			"cellCount:r",
			"blockOff:r",
			"cellStart:rw"
		],
		limit: "b",
		source: ""
	}
];
SCAN_PASSES[0].source = `${scanHead(SCAN_PASSES[0].bindings)}
@compute @workgroup_size(256)
fn main(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) t: u32) {
  let base = wg.x * ${SCAN_BLOCK}u + t * 4u;
  var s = 0u;
  for (var k = 0u; k < 4u; k++) { if (base + k < params.numCells) { s += cellCount[base + k]; } }
  part[t] = s;
  workgroupBarrier();
  for (var off = 128u; off > 0u; off = off >> 1u) {
    if (t < off) { part[t] += part[t + off]; }
    workgroupBarrier();
  }
  if (t == 0u) { blockSum[wg.x] = part[0]; }
}`;
SCAN_PASSES[1].source = `${scanHead(SCAN_PASSES[1].bindings)}
@compute @workgroup_size(256)
fn main(@builtin(local_invocation_index) t: u32) {
  let n = (params.numCells + 1023u) / ${SCAN_BLOCK}u;
  let chunk = (n + 255u) / 256u;
  let b = t * chunk;
  let e = min(b + chunk, n);
  var s = 0u;
  for (var k = b; k < e; k++) { s += blockSum[k]; }
  part[t] = s;
  workgroupBarrier();${SCAN256}
  var acc = 0u;
  if (t > 0u) { acc = part[t - 1u]; }
  for (var k = b; k < e; k++) {
    blockOff[k] = acc;
    acc += blockSum[k];
  }
}`;
SCAN_PASSES[2].source = `${scanHead(SCAN_PASSES[2].bindings)}
@compute @workgroup_size(256)
fn main(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) t: u32) {
  let base = wg.x * ${SCAN_BLOCK}u + t * 4u;
  var c: array<u32, 4>;
  var s = 0u;
  for (var k = 0u; k < 4u; k++) {
    c[k] = select(0u, cellCount[base + k], base + k < params.numCells);
    s += c[k];
  }
  part[t] = s;
  workgroupBarrier();${SCAN256}
  var acc = blockOff[wg.x];
  if (t > 0u) { acc += part[t - 1u]; }
  for (var k = 0u; k < 4u; k++) {
    if (base + k < params.numCells) { cellStart[base + k] = acc; }
    acc += c[k];
  }
}`;
// src/sim.ts
var PARAM_BYTES = 960;
/**
* Position-based fluids on the GPU. Particle spacing d is derived from the target count and the
* block volume, with h = 2d. Mass is 1, and rho0 is measured on the initial lattice, so the fluid
* starts at rest density.
*/
var Sim = class {
	device;
	n;
	d;
	h;
	rho0;
	gridDim;
	numCells;
	cell;
	box;
	buffers = {};
	substeps;
	iterations;
	epsRel = .1;
	scorrRel = .02;
	xsph = .05;
	/** over-relaxation of the position correction */
	omega = 1;
	/** vorticity confinement strength ε (m/s): keeps swirls alive */
	vorticity = .4;
	gravity = [
		0,
		-9.81,
		0
	];
	/** static sphere obstacle: centre and radius (radius 0 = none) */
	obstacle = [
		0,
		0,
		0,
		0
	];
	/** fountain pump: particles in the cylinder (x, z, radius) below pumpTop are driven upwards at speed */
	pump = [
		0,
		0,
		0,
		0
	];
	pumpTop = .15;
	/** three.js library: colliders in tank space, 12 floats each (see PARAMS_WGSL); at most MAX_COLLIDERS */
	colliders = [];
	params;
	hasWgsl;
	upload;
	paramData = new ArrayBuffer(PARAM_BYTES);
	f32 = new Float32Array(this.paramData);
	u32 = new Uint32Array(this.paramData);
	passes = {};
	initial;
	denom;
	constructor(device, opts) {
		this.device = device;
		const { box, block } = opts;
		this.box = box;
		this.substeps = opts.substeps;
		this.iterations = opts.iterations;
		const layout = opts.blocks ?? [{
			o: [
				0,
				0,
				0
			],
			s: block
		}];
		const blockVol = layout.reduce((a, b) => a + b.s[0] * b.s[1] * b.s[2], 0);
		const mask = opts.fillMask;
		const lattice = (d, emit) => {
			let n = 0;
			for (const b of layout) {
				const [nx, ny, nz] = b.s.map((x) => Math.max(1, Math.floor(x / d)));
				for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
					const px = b.o[0] + (x + .5) * d, py = b.o[1] + (y + .5) * d, pz = b.o[2] + (z + .5) * d;
					if (mask && !mask(px, py, pz)) continue;
					n++;
					emit?.(px, py, pz);
				}
			}
			return n;
		};
		let d = Math.cbrt(blockVol / opts.targetCount);
		let surplus = 0;
		if (mask) {
			for (let i = 0; i < 4; i++) {
				const n = lattice(d);
				if (!n) break;
				d *= Math.cbrt(n / opts.targetCount);
			}
			let best = 0, bestN = 1e400;
			for (let k = -80; k <= 80; k++) {
				const t = d * (1 + k * .0025), n = lattice(t);
				if (n >= opts.targetCount && n < bestN) {
					bestN = n;
					best = t;
				}
			}
			if (best) {
				d = best;
				surplus = bestN - opts.targetCount;
			}
		}
		let pts = [];
		lattice(d, (x, y, z) => {
			pts.push(x, y, z);
		});
		if (surplus) {
			let top = -1e400;
			for (let i = 1; i < pts.length; i += 3) top = Math.max(top, pts[i]);
			const topIdx = [];
			for (let i = 0; i < pts.length; i += 3) if (pts[i + 1] > top - .5 * d) topIdx.push(i);
			if (topIdx.length > surplus) {
				const drop = /* @__PURE__ */ new Set();
				topIdx.forEach((p, i) => {
					if (Math.floor((i + 1) * surplus / topIdx.length) > Math.floor(i * surplus / topIdx.length)) drop.add(p);
				});
				const kept = [];
				for (let i = 0; i < pts.length; i += 3) if (!drop.has(i)) kept.push(pts[i], pts[i + 1], pts[i + 2]);
				pts = kept;
			}
		}
		this.n = pts.length / 3;
		if (!this.n) throw new Error("particle-fluids: the initial water is empty (blocks / fillMask)");
		this.d = d;
		this.h = 2 * d;
		this.cell = this.h / (opts.cellDiv ?? 1);
		this.gridDim = box.map((s) => Math.ceil(s / this.cell));
		this.numCells = this.gridDim[0] * this.gridDim[1] * this.gridDim[2];
		const pos = new Float32Array(this.n * 4);
		let k = 0;
		let seed = 12345;
		const rnd = () => ((seed = seed * 1664525 + 0x3c6ef35f >>> 0) / 4294967296 - .5) * .02 * d;
		for (let i = 0; i < pts.length; i += 3) {
			pos[k++] = pts[i] + rnd();
			pos[k++] = pts[i + 1] + rnd();
			pos[k++] = pts[i + 2] + rnd();
			pos[k++] = 0;
		}
		this.initial = pos;
		const { rho0, denom } = latticeConstants(d, this.h);
		this.rho0 = rho0;
		this.denom = denom;
		const vec4Bytes = this.n * 16;
		const mk = (name, size) => {
			if (opts.alloc) {
				this.buffers[name] = opts.alloc(name, Math.max(16, size), name === "pos" ? this.initial : void 0);
				return;
			}
			this.buffers[name] = device.createBuffer({
				label: name,
				size: Math.max(16, size),
				usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC
			});
		};
		for (const b of [
			"pos",
			"vel",
			"pred",
			"posS",
			"velS",
			"predS",
			"predL"
		]) mk(b, vec4Bytes);
		mk("foam", this.n * 4);
		mk("foamS", this.n * 4);
		mk("aniso", this.n * 64);
		mk("cellRank", this.n * 8);
		mk("cellStart", this.numCells * 4);
		mk("cellCount", this.numCells * 4);
		const blocks = Math.ceil(this.numCells / SCAN_BLOCK);
		mk("blockSum", blocks * 4);
		mk("blockOff", blocks * 4);
		this.hasWgsl = opts.wgsl !== false;
		this.upload = opts.upload;
		if (this.hasWgsl) this.params = device.createBuffer({
			label: "simParams",
			size: PARAM_BYTES,
			usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
		});
		const q = typeof location !== "undefined" ? new URLSearchParams(location.search) : new URLSearchParams();
		const pair = (k, d) => q.get(k)?.split(",").map(Number) ?? d;
		FOAM.ta = pair("fta", FOAM.ta);
		FOAM.ke = pair("fke", FOAM.ke);
		if (q.has("fr")) FOAM.rate = Number(q.get("fr"));
		if (q.has("fl")) FOAM.life = Number(q.get("fl"));
		if (q.has("fdbg")) FOAM.debug = Number(q.get("fdbg"));
		if (this.hasWgsl) for (const [name, k] of Object.entries(KERNELS)) this.passes[name] = this.makePass(name, kernelSource(k), k.bindings, k.limit);
		if (this.hasWgsl) for (const s of SCAN_PASSES) this.passes[s.name] = this.makePass(s.name, s.source, s.bindings, s.limit);
		this.reset();
		this.writeParams([
			0,
			0,
			0
		], [
			0,
			0,
			0
		], 0, 1 / 60);
	}
	makePass(name, code, bindings, limit) {
		const module = this.device.createShaderModule({
			label: name,
			code
		});
		const pipeline = this.device.createComputePipeline({
			label: name,
			layout: "auto",
			compute: {
				module,
				entryPoint: "main"
			}
		});
		const entries = [{
			binding: 0,
			resource: { buffer: this.params }
		}];
		bindings.forEach((b, i) => entries.push({
			binding: i + 1,
			resource: { buffer: this.buffers[b.split(":")[0]] }
		}));
		return {
			pipeline,
			bindGroup: this.device.createBindGroup({
				label: name,
				layout: pipeline.getBindGroupLayout(0),
				entries
			}),
			limit
		};
	}
	reset() {
		if (this.upload) {
			this.upload("pos", this.initial);
			this.upload("vel", new Float32Array(this.n * 4));
			this.upload("foam", new Float32Array(this.n));
			return;
		}
		this.device.queue.writeBuffer(this.buffers.pos, 0, this.initial);
		this.device.queue.writeBuffer(this.buffers.vel, 0, new Float32Array(this.n * 4));
		this.device.queue.writeBuffer(this.buffers.foam, 0, new Float32Array(this.n));
	}
	/** Called once per frame (substep dt = frameDt / substeps). */
	writeParams(mouse, mouseVel, mouseStrength, frameDt) {
		const f = this.f32, u = this.u32, h = this.h;
		const dt = frameDt / this.substeps;
		f.set(this.box, 0);
		f[3] = h;
		f.set(this.gravity, 4);
		f[7] = dt;
		f.set(mouse, 8);
		f[11] = .25;
		f.set(mouseVel, 12);
		f[15] = mouseStrength;
		u.set(this.gridDim, 16);
		u[19] = this.n;
		f[20] = this.rho0;
		f[21] = this.epsRel * this.denom;
		f[22] = this.scorrRel / this.denom;
		f[23] = this.xsph;
		f[24] = 315 / (64 * Math.PI * h ** 9);
		f[25] = 45 / (Math.PI * h ** 6);
		f[26] = poly6(.2 * h, h);
		f[27] = .5 * this.d;
		u[28] = this.numCells;
		f[29] = .5 * h / dt * 4;
		f[30] = .5 * this.d;
		f[31] = this.cell;
		f[32] = this.omega;
		f[33] = this.vorticity;
		f[34] = this.pumpTop;
		f.set(this.obstacle, 36);
		f.set(this.pump, 40);
		const nc = Math.min(this.colliders.length, 16);
		u[44] = nc;
		for (let k = 0; k < nc; k++) f.set(this.colliders[k], 48 + 12 * k);
		if (this.params) this.device.queue.writeBuffer(this.params, 0, this.paramData);
	}
	/** kernel names in dispatch order for one frame */
	schedule() {
		const out = [];
		for (let s = 0; s < this.substeps; s++) {
			out.push("predict", "clear", "count", "scanReduce", "scanBlocks", "scanApply", "scatter", "scatterFoam");
			for (let it = 0; it < this.iterations; it++) out.push("lambda", "delta");
			out.push("velUpdate", "final");
		}
		return out;
	}
	dispatch(pass, name) {
		const p = this.passes[name];
		const groups = p.limit === "one" ? 1 : p.limit === "b" ? Math.ceil(this.numCells / SCAN_BLOCK) : Math.ceil((p.limit === "p" ? this.n : this.numCells) / 128);
		pass.setPipeline(p.pipeline);
		pass.setBindGroup(0, p.bindGroup);
		pass.dispatchWorkgroups(groups);
	}
	/** anisotropic kernels into buffers.aniso (on demand, after a frame; see KERNELS.aniso) */
	encodeAniso(pass) {
		if (this.posSorted) {
			this.dispatch(pass, "aniso");
			return;
		}
		for (const k of [
			"copyPred",
			"clear",
			"count",
			"scanReduce",
			"scanBlocks",
			"scanApply",
			"scatter",
			"anisoS"
		]) this.dispatch(pass, k);
	}
	/** false while APIC or MLS-MPM moves the particles: pos is then not in cell order */
	posSorted = true;
	/** the whole frame in one compute pass (normal operation) */
	encode(pass) {
		for (const name of this.schedule()) this.dispatch(pass, name);
	}
	/** one compute pass per kernel dispatch, each timed as 'sim.<kernel>' (profiling; adds pass overhead) */
	encodeProfiled(enc, prof) {
		for (const name of this.schedule()) {
			const pass = enc.beginComputePass({ timestampWrites: prof.slot("sim." + name) });
			this.dispatch(pass, name);
			pass.end();
		}
	}
};
function poly6(r, h) {
	const x = h * h - r * r;
	return x > 0 ? 315 / (64 * Math.PI * h ** 9) * x * x * x : 0;
}
/** rho0 = Σ W over a cubic lattice (mass 1); denom = Σ|∇C|² for an interior particle. */
function latticeConstants(d, h) {
	const R = Math.ceil(h / d);
	let rho0 = 0;
	const grads = [];
	for (let z = -R; z <= R; z++) for (let y = -R; y <= R; y++) for (let x = -R; x <= R; x++) {
		const rx = x * d, ry = y * d, rz = z * d;
		const r = Math.hypot(rx, ry, rz);
		if (r >= h) continue;
		rho0 += poly6(r, h);
		if (r > 0) {
			const g = -45 / (Math.PI * h ** 6) * (h - r) ** 2 / r;
			grads.push([
				g * rx,
				g * ry,
				g * rz
			]);
		}
	}
	let denom = 0;
	for (const g of grads) denom += (g[0] ** 2 + g[1] ** 2 + g[2] ** 2) / (rho0 * rho0);
	return {
		rho0,
		denom
	};
}
// src/tslSolver.ts
var { Fn: Fn$3, If: If$3, Loop: Loop$2, atomicAdd, atomicStore, clamp: clamp$3, floor, instanceIndex: instanceIndex$1, invocationLocalIndex, ivec3, select: select$3, storage: storage$3, uint: uint$3, uniform: uniform$4, uvec2, vec4: vec4$4, workgroupArray, workgroupBarrier, workgroupId, uniformArray, vec3: vec3$4, float: float$4, int: int$3, length, normalize: normalize$3, dot: dot$5, cross: cross$3, abs: abs$3, exp: exp$2, max: max$3, min: min$4, sqrt: sqrt$1, Continue } = TSL;
/** element layout of each solver buffer: TSL type, items per element, typed array */
var LAYOUT = {
	pos: [
		"vec4",
		4,
		"f"
	],
	vel: [
		"vec4",
		4,
		"f"
	],
	pred: [
		"vec4",
		4,
		"f"
	],
	posS: [
		"vec4",
		4,
		"f"
	],
	velS: [
		"vec4",
		4,
		"f"
	],
	predS: [
		"vec4",
		4,
		"f"
	],
	predL: [
		"vec4",
		4,
		"f"
	],
	foam: [
		"float",
		1,
		"f"
	],
	foamS: [
		"float",
		1,
		"f"
	],
	aniso: [
		"vec4",
		4,
		"f"
	],
	cellRank: [
		"uvec2",
		2,
		"u"
	],
	cellStart: [
		"uint",
		1,
		"u"
	],
	cellCount: [
		"uint",
		1,
		"u"
	],
	blockSum: [
		"uint",
		1,
		"u"
	],
	blockOff: [
		"uint",
		1,
		"u"
	]
};
/**
* Allocates the solver's buffers as three.js storage attributes. Pass `alloc` to the Sim; the
* attributes stay in `attrs` for the TSL kernels.
*/
var TslBuffers = class {
	renderer;
	shared;
	attrs = {};
	/**
	* shared: also hand the GPUBuffers to WGSL (the reference solver or WGSL rendering passes read
	* them); this needs three.js's backend. Without it the attributes are plain three.js objects,
	* created on the GPU by three.js on first use (filled with their array: the initial state).
	*/
	constructor(renderer, shared = true) {
		this.renderer = renderer;
		this.shared = shared;
	}
	alloc = (name, size, init) => {
		const [, item, kind] = LAYOUT[name];
		const n = Math.max(1, Math.ceil(size / 4 / item));
		const arr = kind === "f" ? new Float32Array(n * item) : new Uint32Array(n * item);
		if (init) arr.set(init);
		const a = name === "pos" || name === "foam" ? new StorageInstancedBufferAttribute(arr, item) : new StorageBufferAttribute(arr, item);
		this.attrs[name] = a;
		if (!this.shared) return void 0;
		const backend = this.renderer.backend;
		backend.createStorageAttribute(a);
		return backend.get(a).buffer;
	};
	/** reset upload through three.js: the attribute's array, re-sent on its next use */
	/** set once three.js has used the attributes (after the first renderer.compute) */
	live = false;
	upload = (name, data) => {
		if (!this.live) return;
		const a = this.attrs[name];
		a.array.set(data);
		a.needsUpdate = true;
	};
	node(name) {
		const [type, item] = LAYOUT[name];
		const a = this.attrs[name];
		return storage$3(a, type, a.array.length / item);
	}
};
/** The solver kernels in TSL. `kernels[name]` is the compute node that replaces WGSL kernel `name`. */
var TslSolver = class {
	sim;
	bufs;
	kernels = {};
	buffers;
	/** user forces and SDF colliders, compiled into predict and delta (see rebuild) */
	forces = [];
	sdfs = [];
	time = uniform$4(0);
	dt = uniform$4(0);
	n = uniform$4(0, "uint");
	numCells = uniform$4(0, "uint");
	cell = uniform$4(0);
	gx = uniform$4(0, "uint");
	gy = uniform$4(0, "uint");
	gz = uniform$4(0, "uint");
	numColliders = uniform$4(0, "uint");
	pv = Array.from({ length: 60 }, () => new Vector4());
	pa = uniformArray(this.pv, "vec4");
	constructor(sim, bufs) {
		this.sim = sim;
		this.bufs = bufs;
		this.buffers = bufs;
		const b = bufs;
		const { n: N, numCells: NC } = sim;
		const B = (name) => b.node(name);
		const P = this;
		{
			const posS = B("posS"), predS = B("predS"), velS = B("velS");
			this.kernels.velUpdate = Fn$3(() => {
				const i = instanceIndex$1;
				If$3(i.lessThan(P.n), () => {
					const v = velS.element(i);
					v.assign(vec4$4(predS.element(i).xyz.sub(posS.element(i).xyz).div(P.dt), v.w));
				});
			})().compute(N, [128]);
		}
		{
			const cc = B("cellCount").toAtomic();
			this.kernels.clear = Fn$3(() => {
				const i = instanceIndex$1;
				If$3(i.lessThan(P.numCells), () => {
					atomicStore(cc.element(i), uint$3(0));
				});
			})().compute(NC, [128]);
		}
		{
			const pred = B("pred"), rank = B("cellRank"), cc = B("cellCount").toAtomic();
			this.kernels.count = Fn$3(() => {
				const i = instanceIndex$1;
				If$3(i.lessThan(P.n), () => {
					const c = clamp$3(ivec3(floor(pred.element(i).xyz.div(P.cell))), ivec3(0), ivec3(P.gx, P.gy, P.gz).sub(1));
					const ci = uint$3(c.x).add(P.gx.mul(uint$3(c.y).add(P.gy.mul(uint$3(c.z))))).toVar();
					rank.element(i).assign(uvec2(ci, atomicAdd(cc.element(ci), uint$3(1))));
				});
			})().compute(N, [128]);
		}
		const blocks = Math.ceil(NC / SCAN_BLOCK);
		{
			const cc = B("cellCount"), bs = B("blockSum");
			const part = workgroupArray("uint", 256);
			this.kernels.scanReduce = Fn$3(() => {
				const t = invocationLocalIndex;
				const base = workgroupId.x.mul(SCAN_BLOCK).add(t.mul(4));
				const s = uint$3(0).toVar();
				Loop$2(4, ({ i: k }) => {
					const idx = base.add(uint$3(k));
					If$3(idx.lessThan(P.numCells), () => {
						s.addAssign(cc.element(idx));
					});
				});
				part.element(t).assign(s);
				workgroupBarrier();
				const off = uint$3(128).toVar();
				Loop$2(off.greaterThan(0), () => {
					If$3(t.lessThan(off), () => {
						part.element(t).addAssign(part.element(t.add(off)));
					});
					workgroupBarrier();
					off.shiftRightAssign(1);
				});
				If$3(t.equal(0), () => {
					bs.element(workgroupId.x).assign(part.element(uint$3(0)));
				});
			})().compute(blocks * 256, [256]);
		}
		const scan256 = (part, t) => {
			const off = uint$3(1).toVar();
			Loop$2(off.lessThan(256), () => {
				const v = uint$3(0).toVar();
				If$3(t.greaterThanEqual(off), () => {
					v.assign(part.element(t.sub(off)));
				});
				workgroupBarrier();
				part.element(t).addAssign(v);
				workgroupBarrier();
				off.shiftLeftAssign(1);
			});
		};
		{
			const bs = B("blockSum"), bo = B("blockOff");
			const part = workgroupArray("uint", 256);
			const nb = blocks;
			const chunk = Math.ceil(nb / 256);
			this.kernels.scanBlocks = Fn$3(() => {
				const t = invocationLocalIndex;
				const b0 = t.mul(chunk);
				const e = b0.add(chunk).min(nb);
				const s = uint$3(0).toVar();
				const k = b0.toVar();
				Loop$2(k.lessThan(e), () => {
					s.addAssign(bs.element(k));
					k.addAssign(1);
				});
				part.element(t).assign(s);
				workgroupBarrier();
				scan256(part, t);
				const acc = select$3(t.greaterThan(0), part.element(t.sub(1).max(0)), uint$3(0)).toVar();
				k.assign(b0);
				Loop$2(k.lessThan(e), () => {
					bo.element(k).assign(acc);
					acc.addAssign(bs.element(k));
					k.addAssign(1);
				});
			})().compute(256, [256]);
		}
		{
			const cc = B("cellCount"), bo = B("blockOff"), cs = B("cellStart");
			const part = workgroupArray("uint", 256);
			this.kernels.scanApply = Fn$3(() => {
				const t = invocationLocalIndex;
				const base = workgroupId.x.mul(SCAN_BLOCK).add(t.mul(4)).toVar();
				const c0 = select$3(base.lessThan(P.numCells), cc.element(base), uint$3(0)).toVar();
				const c1 = select$3(base.add(1).lessThan(P.numCells), cc.element(base.add(1)), uint$3(0)).toVar();
				const c2 = select$3(base.add(2).lessThan(P.numCells), cc.element(base.add(2)), uint$3(0)).toVar();
				const c3 = select$3(base.add(3).lessThan(P.numCells), cc.element(base.add(3)), uint$3(0)).toVar();
				part.element(t).assign(c0.add(c1).add(c2).add(c3));
				workgroupBarrier();
				scan256(part, t);
				const acc = bo.element(workgroupId.x).toVar();
				If$3(t.greaterThan(0), () => {
					acc.addAssign(part.element(t.sub(1)));
				});
				const put = (k, c) => {
					If$3(base.add(k).lessThan(P.numCells), () => {
						cs.element(base.add(k)).assign(acc);
					});
					acc.addAssign(c);
				};
				put(0, c0);
				put(1, c1);
				put(2, c2);
				put(3, c3);
			})().compute(blocks * 256, [256]);
		}
		this.buildSolver();
	}
	helpers() {
		const P = this, pa = this.pa;
		const v = (k) => pa.element(k);
		const h = v(0).w, rho0 = v(5).x, poly6 = v(6).x, spikyGrad = v(6).y, margin = v(6).w;
		const Wpoly6 = Fn$3(([r2]) => {
			const x = h.mul(h).sub(r2);
			return poly6.mul(x).mul(x).mul(x);
		});
		const hash = Fn$3(([x]) => {
			const w = x.mul(uint$3(747796405)).add(uint$3(0xac564b05)).toVar();
			w.assign(w.shiftRight(w.shiftRight(uint$3(28)).add(uint$3(4))).bitXor(w).mul(uint$3(277803737)));
			return w.shiftRight(uint$3(22)).bitXor(w);
		}).setLayout({
			name: "hash",
			type: "uint",
			inputs: [{
				name: "x",
				type: "uint"
			}]
		});
		const hash3 = Fn$3(([x]) => {
			const a = hash(x).toVar(), b2 = hash(a).toVar(), c = hash(b2).toVar();
			return vec3$4(float$4(a), float$4(b2), float$4(c)).div(0xffffffff).mul(2).sub(1);
		}).setLayout({
			name: "hash3",
			type: "vec3",
			inputs: [{
				name: "x",
				type: "uint"
			}]
		});
		const gradSpiky = Fn$3(([rv, r, i, j]) => {
			const out = vec3$4(0).toVar();
			If$3(r.lessThan(h.mul(1e-5)), () => {
				const u = normalize$3(hash3(hash(min$4(i, j)).bitXor(max$3(i, j))).add(vec3$4(.001)));
				out.assign(spikyGrad.negate().mul(h).mul(h).mul(select$3(i.lessThan(j), u, u.negate())));
			}).Else(() => {
				const x = h.sub(r);
				out.assign(spikyGrad.negate().mul(x).mul(x).div(r).mul(rv));
			});
			return out;
		});
		const qrot = (q, w) => {
			const t = cross$3(q.xyz, w).mul(2);
			return w.add(q.w.mul(t)).add(cross$3(q.xyz, t));
		};
		const clampBox = Fn$3(([p, i]) => {
			const m = vec3$4(margin).add(hash3(i.bitXor(uint$3(0x9e3779b9))).mul(.5).add(.5).mul(margin.mul(.5))).toVar();
			const q = clamp$3(p, m, v(0).xyz.sub(m)).toVar();
			const ob = v(9);
			If$3(ob.w.greaterThan(0), () => {
				const o = q.sub(ob.xyz).toVar();
				const l = length(o);
				const rr = ob.w.add(m.x);
				If$3(l.lessThan(rr), () => {
					q.assign(ob.xyz.add(select$3(l.greaterThan(1e-6), o.div(l), vec3$4(0, 1, 0)).mul(rr)));
				});
			});
			Loop$2({
				start: uint$3(0),
				end: P.numColliders,
				type: "uint",
				name: "k"
			}, ({ k }) => {
				const a = pa.element(uint$3(12).add(k.mul(3))).toVar(), b = pa.element(uint$3(13).add(k.mul(3))).toVar(), rq = pa.element(uint$3(14).add(k.mul(3))).toVar();
				const mm = m.x;
				If$3(a.w.equal(1), () => {
					const o = q.sub(a.xyz).toVar();
					const l = length(o);
					const rr = b.x.add(mm);
					If$3(l.lessThan(rr), () => {
						q.assign(a.xyz.add(select$3(l.greaterThan(1e-6), o.div(l), vec3$4(0, 1, 0)).mul(rr)));
					});
				}).Else(() => {
					const ql = qrot(vec4$4(rq.xyz.negate(), rq.w), q.sub(a.xyz)).toVar();
					const he = b.xyz.add(vec3$4(mm)).toVar();
					const pen = he.sub(abs$3(ql)).toVar();
					If$3(pen.x.greaterThan(0).and(pen.y.greaterThan(0)).and(pen.z.greaterThan(0)), () => {
						const o = ql.toVar();
						If$3(pen.x.lessThanEqual(pen.y).and(pen.x.lessThanEqual(pen.z)), () => {
							o.x.assign(select$3(ql.x.greaterThanEqual(0), he.x, he.x.negate()));
						}).ElseIf(pen.y.lessThanEqual(pen.z), () => {
							o.y.assign(select$3(ql.y.greaterThanEqual(0), he.y, he.y.negate()));
						}).Else(() => {
							o.z.assign(select$3(ql.z.greaterThanEqual(0), he.z, he.z.negate()));
						});
						q.assign(a.xyz.add(qrot(rq, o)));
					});
				});
			});
			for (const sdf of P.sdfs) {
				const e = margin.mul(.5);
				const d = float$4(sdf(q, P.time)).toVar();
				If$3(d.lessThan(m.x), () => {
					const ex = vec3$4(e, 0, 0), ey = vec3$4(0, e, 0), ez = vec3$4(0, 0, e);
					const g = vec3$4(float$4(sdf(q.add(ex), P.time)).sub(float$4(sdf(q.sub(ex), P.time))), float$4(sdf(q.add(ey), P.time)).sub(float$4(sdf(q.sub(ey), P.time))), float$4(sdf(q.add(ez), P.time)).sub(float$4(sdf(q.sub(ez), P.time)))).toVar();
					const gl = length(g).toVar();
					If$3(gl.greaterThan(1e-9), () => {
						q.subAssign(g.div(gl).mul(d.sub(m.x)));
					});
				});
			}
			return q;
		});
		const cellCoord = (p) => clamp$3(ivec3(floor(p.div(v(7).w))), ivec3(0), ivec3(P.gx, P.gy, P.gz).sub(1));
		const cellIndex = (x, y, z) => uint$3(x).add(P.gx.mul(uint$3(y).add(P.gy.mul(uint$3(z)))));
		return {
			v,
			h,
			rho0,
			Wpoly6,
			gradSpiky,
			clampBox,
			cellCoord,
			cellIndex
		};
	}
	/** neighbour loop of shaders/sim.ts ("Strips"): body(j) for every particle in the 3 x-cells rows */
	neighbors(H, cs, cc, pi, body) {
		const P = this;
		const rc = Math.round(this.sim.h / this.sim.cell);
		const ci = H.cellCoord(pi).toVar();
		const x0 = max$3(ci.x.sub(rc), int$3(0)).toVar();
		const x1 = min$4(ci.x.add(rc), int$3(P.gx).sub(1)).toVar();
		Loop$2({
			start: int$3(-rc),
			end: int$3(rc),
			condition: "<=",
			type: "int",
			name: "dz"
		}, ({ dz }) => {
			Loop$2({
				start: int$3(-rc),
				end: int$3(rc),
				condition: "<=",
				type: "int",
				name: "dy"
			}, ({ dy }) => {
				const cy = ci.y.add(dy).toVar(), cz = ci.z.add(dz).toVar();
				If$3(cy.lessThan(0).or(cz.lessThan(0)).or(cy.greaterThanEqual(int$3(P.gy))).or(cz.greaterThanEqual(int$3(P.gz))), () => {
					Continue();
				});
				const first = H.cellIndex(x0, cy, cz).toVar(), last = H.cellIndex(x1, cy, cz).toVar();
				Loop$2({
					start: cs.element(first).toVar(),
					end: cs.element(last).add(cc.element(last)).toVar(),
					type: "uint",
					name: "j"
				}, ({ j }) => {
					body(j);
				});
			});
		});
	}
	buildSolver() {
		const P = this, b = this.bufs, N = this.sim.n;
		const B = (name) => b.node(name);
		const H = this.helpers();
		const { v, h, rho0 } = H;
		const dt = v(1).w;
		{
			const pos = B("pos"), vel = B("vel"), pred = B("pred");
			this.kernels.predict = Fn$3(() => {
				const i = instanceIndex$1;
				If$3(i.lessThan(P.n), () => {
					const x = pos.element(i).xyz.toVar();
					const vv = vel.element(i).xyz.add(v(1).xyz.mul(dt)).toVar();
					if (P.forces.length) {
						const v0 = vv.toVar();
						for (const f of P.forces) vv.addAssign(vec3$4(f(x, v0, P.time)).mul(dt));
					}
					If$3(v(3).w.greaterThan(0), () => {
						const d = length(x.sub(v(2).xyz)).toVar();
						If$3(d.lessThan(v(2).w), () => {
							const w = float$4(1).sub(d.div(v(2).w));
							vv.assign(TSL.mix(vv, v(3).xyz, clamp$3(w.mul(w).mul(v(3).w), 0, 1)));
						});
					});
					const pump = v(10);
					If$3(pump.w.greaterThan(0).and(x.y.lessThan(v(8).z)).and(length(x.xz.sub(pump.xy)).lessThan(pump.z)), () => {
						vv.assign(vec3$4(vv.x.mul(.8), max$3(vv.y, pump.w), vv.z.mul(.8)));
					});
					const sp = length(vv).toVar();
					If$3(sp.greaterThan(v(7).y), () => {
						vv.mulAssign(v(7).y.div(sp));
					});
					vel.element(i).assign(vec4$4(vv, vel.element(i).w));
					pred.element(i).assign(vec4$4(H.clampBox(x.add(vv.mul(dt)), i), 0));
				});
			})().compute(N, [128]);
		}
		{
			const pos = B("pos"), vel = B("vel"), pred = B("pred"), rank = B("cellRank"), cs = B("cellStart");
			const posS = B("posS"), velS = B("velS"), predS = B("predS"), foam = B("foam"), foamS = B("foamS");
			this.kernels.scatter = Fn$3(() => {
				const i = instanceIndex$1;
				If$3(i.lessThan(P.n), () => {
					const cr = rank.element(i).toVar();
					const j = cs.element(cr.x).add(cr.y).toVar();
					posS.element(j).assign(pos.element(i));
					velS.element(j).assign(vel.element(i));
					predS.element(j).assign(pred.element(i));
				});
			})().compute(N, [128]);
			this.kernels.scatterFoam = Fn$3(() => {
				const i = instanceIndex$1;
				If$3(i.lessThan(P.n), () => {
					const cr = rank.element(i).toVar();
					foamS.element(cs.element(cr.x).add(cr.y)).assign(foam.element(i));
				});
			})().compute(N, [128]);
		}
		{
			const predS = B("predS"), cs = B("cellStart"), cc = B("cellCount"), predL = B("predL");
			this.kernels.lambda = Fn$3(() => {
				const i = instanceIndex$1;
				If$3(i.lessThan(P.n), () => {
					const pi = predS.element(i).xyz.toVar();
					const h2 = h.mul(h).toVar();
					const rho = float$4(0).toVar(), gsum = vec3$4(0).toVar(), gsq = float$4(0).toVar();
					this.neighbors(H, cs, cc, pi, (j) => {
						const rv = pi.sub(predS.element(j).xyz).toVar();
						const r2 = dot$5(rv, rv).toVar();
						If$3(r2.lessThan(h2), () => {
							rho.addAssign(H.Wpoly6(r2));
							If$3(j.notEqual(i), () => {
								const g = H.gradSpiky(rv, sqrt$1(r2), i, j).div(rho0).toVar();
								gsum.addAssign(g);
								gsq.addAssign(dot$5(g, g));
							});
						});
					});
					const C = max$3(rho.div(rho0).sub(1), 0);
					predL.element(i).assign(vec4$4(pi, C.negate().div(gsq.add(dot$5(gsum, gsum)).add(v(5).y))));
				});
			})().compute(N, [128]);
		}
		{
			const predL = B("predL"), cs = B("cellStart"), cc = B("cellCount"), predS = B("predS");
			this.kernels.delta = Fn$3(() => {
				const i = instanceIndex$1;
				If$3(i.lessThan(P.n), () => {
					const own = predL.element(i).toVar();
					const pi = own.xyz.toVar(), li = own.w.toVar();
					const h2 = h.mul(h).toVar();
					const d = vec3$4(0).toVar();
					this.neighbors(H, cs, cc, pi, (j) => {
						If$3(j.notEqual(i), () => {
							const pj = predL.element(j).toVar();
							const rv = pi.sub(pj.xyz).toVar();
							const r2 = dot$5(rv, rv).toVar();
							If$3(r2.lessThan(h2), () => {
								const w = H.Wpoly6(r2).div(v(6).z).toVar();
								const w2 = w.mul(w).toVar();
								const scorr = v(5).z.negate().mul(w2).mul(w2);
								d.addAssign(li.add(pj.w).add(scorr).mul(H.gradSpiky(rv, sqrt$1(r2), i, j)));
							});
						});
					});
					d.mulAssign(v(8).x.div(rho0));
					const l = length(d).toVar();
					If$3(l.greaterThan(v(7).z), () => {
						d.mulAssign(v(7).z.div(l));
					});
					predS.element(i).assign(vec4$4(H.clampBox(pi.add(d), i), 0));
				});
			})().compute(N, [128]);
		}
		{
			if (FOAM.debug) throw new Error("TSL solver: foam debug modes (fdbg) are WGSL-only");
			const predS = B("predS"), velS = B("velS"), cs = B("cellStart"), cc = B("cellCount"), foamS = B("foamS");
			const pos = B("pos"), vel = B("vel"), foam = B("foam");
			const [ta0, ta1] = FOAM.ta, [ke0, ke1] = FOAM.ke;
			this.kernels.final = Fn$3(() => {
				const i = instanceIndex$1;
				If$3(i.lessThan(P.n), () => {
					const pi = predS.element(i).xyz.toVar();
					const vi = velS.element(i).xyz.toVar();
					const h2 = h.mul(h).toVar();
					const wPrev = velS.element(i).w.toVar();
					const acc = vec3$4(0).toVar(), w = vec3$4(0).toVar(), eta = vec3$4(0).toVar();
					const rho = H.Wpoly6(float$4(0)).toVar();
					const foamy = dot$5(vi, vi).mul(.5).greaterThan(ke0).toVar();
					const trapped = float$4(0).toVar();
					const vort = v(8).y;
					this.neighbors(H, cs, cc, pi, (j) => {
						If$3(j.notEqual(i), () => {
							const rv = pi.sub(predS.element(j).xyz).toVar();
							const r2 = dot$5(rv, rv).toVar();
							If$3(r2.lessThan(h2), () => {
								const vj = velS.element(j).toVar();
								const vij = vj.xyz.sub(vi).toVar();
								const wp = H.Wpoly6(r2).toVar();
								acc.addAssign(vij.mul(wp));
								rho.addAssign(wp);
								const vl = length(vij).toVar();
								If$3(foamy.and(vl.greaterThan(1e-6)), () => {
									const r = sqrt$1(r2).toVar();
									trapped.addAssign(vl.mul(float$4(1).sub(dot$5(vij.negate().div(vl), rv.div(max$3(r, 1e-6))))).mul(float$4(1).sub(r.div(h))));
								});
								If$3(vort.greaterThan(0), () => {
									const g = H.gradSpiky(rv, sqrt$1(r2), i, j).toVar();
									w.addAssign(cross$3(g, vij));
									eta.addAssign(vj.w.sub(wPrev).mul(g));
								});
							});
						});
					});
					w.divAssign(rho0);
					const vv = vi.add(v(5).w.mul(acc).div(rho0)).toVar();
					If$3(vort.greaterThan(0), () => {
						const el = length(eta).toVar();
						If$3(el.greaterThan(1e-9), () => {
							vv.addAssign(dt.mul(vort).mul(cross$3(eta.div(el), w)));
						});
					});
					const sp = length(vv).toVar();
					If$3(sp.greaterThan(v(7).y), () => {
						vv.mulAssign(v(7).y.div(sp));
					});
					vel.element(i).assign(vec4$4(vv, length(w)));
					const ek = dot$5(vv, vv).mul(.5).toVar();
					const src = clamp$3(trapped.sub(ta0).div(ta1 - ta0), 0, 1).mul(clamp$3(ek.sub(ke0).div(ke1 - ke0), 0, 1));
					foam.element(i).assign(clamp$3(foamS.element(i).mul(exp$2(dt.negate().div(FOAM.life))).add(dt.mul(FOAM.rate).mul(src)), 0, 1));
					pos.element(i).assign(vec4$4(pi, rho.div(rho0)));
				});
			})().compute(N, [128]);
		}
	}
	/** rebuild the kernels after forces or SDF colliders change (recompiles the pipelines) */
	rebuild() {
		this.buildSolver();
	}
	/** copy the parameters the TSL kernels use from the Sim's uniform block (call after writeParams) */
	syncParams() {
		const f = new Float32Array(this.sim.paramData), u = new Uint32Array(this.sim.paramData);
		this.dt.value = f[7];
		this.gx.value = u[16];
		this.gy.value = u[17];
		this.gz.value = u[18];
		this.n.value = u[19];
		this.numCells.value = u[28];
		this.cell.value = f[31];
		this.numColliders.value = u[44];
		for (let k = 0; k < this.pv.length; k++) this.pv[k].fromArray(f, 4 * k);
	}
};
// src/simulation.ts
/** the initial-water mask for create(): the user's fillMask and the cylinder shape */
/** shape: { cylinder } → box, blocks and shape 'cylinder' */
function cylinderOptions(o) {
	if (typeof o.shape !== "object") return o;
	const { radius: R, height = 2 * o.shape.cylinder.radius, depth } = o.shape.cylinder;
	const w = 2 * R + .02;
	return {
		...o,
		shape: "cylinder",
		box: [
			w,
			height,
			w
		],
		blocks: o.blocks ?? [{
			o: [
				0,
				0,
				0
			],
			s: [
				w,
				depth ?? .3 * height,
				w
			]
		}]
	};
}
function cylinderMask(o, box) {
	const user = o.fillMask;
	if (o.shape !== "cylinder") return user;
	const r = Math.min(box[0], box[2]) / 2 - .02, cx = box[0] / 2, cz = box[2] / 2;
	return (x, y, z) => Math.hypot(x - cx, z - cz) < r && (!user || user(x, y, z));
}
/** Thrown by `FluidSimulation.create` when the renderer cannot run the solver. */
var FluidUnsupportedError = class extends Error {
	name = "FluidUnsupportedError";
};
/**
* Position-based fluids (Macklin & Müller 2013) on the renderer's own GPUDevice.
* The solver is the WGSL of the research app (`web/src/sim.ts`), unchanged. After each step the
* particle positions are copied into `positions`, a three.js storage attribute that TSL
* materials can read.
*/
var FluidSimulation = class FluidSimulation {
	renderer3;
	sim;
	/**
	* The actual particle count: the initial lattice nearest to the requested `count` (rounded to
	* whole layers per block, and trimmed by shape / fillMask), so usually a little off.
	*/
	count;
	/** particle spacing d in metres (lattice step of the initial water; kernel radius h = 2d) */
	spacing;
	/** xyz = position in tank space, w = density ratio (spray < 1) */
	positions;
	/** per-particle foam amount (0..1+), from the PBF `final` kernel */
	foam;
	foamTarget;
	/** the renderer's GPUDevice (three.js internals: only the WGSL paths use it) */
	get device() {
		return this.renderer3.backend.device;
	}
	/**
	* Whether WGSL objects exist next to the TSL ones (solver: 'wgsl', withReference, or wgslPasses):
	* only then do the solver's buffers have GPUBuffers and the rendering passes build WGSL.
	*/
	wgsl;
	target;
	paused = false;
	/** optional GPU timing (benchmarks): one 'sim' slot per step */
	profiler;
	/** the TSL kernels, when created with solver: 'tsl' */
	tsl;
	/** in TSL mode, the kernel names that run in TSL (default: all ported ones) */
	tslKernels = /* @__PURE__ */ new Set();
	renderer;
	constructor(renderer3, wgsl, sim, positions, target, foam, foamTarget) {
		this.renderer3 = renderer3;
		this.foam = foam;
		this.foamTarget = foamTarget;
		this.wgsl = wgsl;
		this.sim = sim;
		this.count = sim.n;
		this.spacing = sim.d;
		this.positions = positions;
		this.target = target;
	}
	/**
	* Whether the water can run on this renderer: true only on the WebGPU backend. On three.js's
	* WebGL2 fallback the library shows no water (no CPU or wave stand-in); the app decides what to show.
	*/
	static async isSupported(renderer) {
		await renderer.init();
		return renderer.backend.isWebGPUBackend === true;
	}
	/** `renderer` must be a WebGPURenderer on the WebGPU backend; otherwise throws FluidUnsupportedError. */
	static async create(renderer, o = {}) {
		await renderer.init();
		const backend = renderer.backend;
		if (!await FluidSimulation.isSupported(renderer)) throw new FluidUnsupportedError("particle-fluids needs the WebGPU backend; three.js is on its WebGL2 fallback");
		o = cylinderOptions(o);
		const box = o.box ?? [
			2,
			1.4,
			1
		];
		const opts = {
			targetCount: o.count ?? 32768,
			box,
			block: [
				.75,
				1.1,
				1
			],
			blocks: o.blocks,
			fillMask: cylinderMask(o, box),
			substeps: o.substeps ?? 2,
			iterations: o.iterations ?? 2,
			cellDiv: 2
		};
		const tsl = (o.solver ?? "tsl") === "tsl";
		const wgsl = !tsl || !!o.withReference || !!o.wgslPasses;
		const tslBufs = tsl ? new TslBuffers(renderer, wgsl) : void 0;
		if (tslBufs) {
			opts.alloc = tslBufs.alloc;
			if (!o.withReference) {
				opts.wgsl = false;
				opts.upload = tslBufs.upload;
			}
		}
		const sim = new Sim(wgsl ? backend.device : void 0, opts);
		let fs;
		if (tslBufs) {
			const pa = tslBufs.attrs.pos, fa = tslBufs.attrs.foam;
			fs = new FluidSimulation(renderer, wgsl, sim, pa, sim.buffers.pos, fa, sim.buffers.foam);
		} else {
			const positions = new StorageInstancedBufferAttribute(sim.n, 4);
			backend.createStorageAttribute(positions);
			const target = backend.get(positions).buffer;
			if (!target) throw new Error("three.js did not allocate the storage attribute");
			const foam = new StorageInstancedBufferAttribute(sim.n, 1);
			backend.createStorageAttribute(foam);
			fs = new FluidSimulation(renderer, true, sim, positions, target, foam, backend.get(foam).buffer);
		}
		if (tslBufs) {
			fs.tsl = new TslSolver(sim, tslBufs);
			fs.tslKernels = new Set(Object.keys(fs.tsl.kernels));
			fs.renderer = renderer;
		}
		if (o.shape === "cylinder") {
			if (!fs.tsl) throw new Error("shape 'cylinder' needs the TSL solver");
			const r = Math.min(box[0], box[2]) / 2, cx = box[0] / 2, cz = box[2] / 2;
			fs.addSdfCollider((p) => float$5(r).sub(vec2$4(p.x.sub(cx), p.z.sub(cz)).length()));
		}
		fs.copyOut();
		return fs;
	}
	/**
	* The object whose local space is the tank (spans [0, box]); usually the parent of the surface.
	* Colliders and gravity are converted into it every step. Without it, the tank is at the origin.
	*/
	frame = null;
	/** the floor centre in tank space, (box.x / 2, 0, box.z / 2): the axis of a cylinder tank */
	get center() {
		const b = this.sim.box;
		return [
			b[0] / 2,
			0,
			b[2] / 2
		];
	}
	/**
	* A frame whose origin is the tank's floor centre: returns an outer group to place in your scene
	* (put it where the middle of the tank floor should be) and makes its inner child `fluid.frame`.
	* Add the surface and foam to `fluid.frame`. Forces, SDFs and jets still take tank space (corner
	* at 0; `fluid.center` is the middle).
	*/
	centeredFrame() {
		const outer = new Group(), inner = new Group(), c = this.center;
		outer.name = "fluid.tank";
		inner.name = "fluid.frame";
		inner.position.set(-c[0], 0, -c[2]);
		outer.add(inner);
		this.frame = inner;
		return outer;
	}
	/** gravity in world space (m/s²); rotated into the tank frame, so a tilted tank sloshes */
	gravity = new Vector3(0, -9.81, 0);
	colliders = [];
	/** Make `object` push the water as a sphere of `radius` (world units) around its origin. */
	addSphereCollider(object, radius) {
		return this.add({
			object,
			kind: "sphere",
			size: new Vector3(radius, radius, radius)
		});
	}
	/** Make `object` push the water as a box of `size` (its local units, so its scale applies). */
	addBoxCollider(object, size) {
		const v = Array.isArray(size) ? new Vector3(...size) : size.clone();
		return this.add({
			object,
			kind: "box",
			size: v
		});
	}
	/** simulated time in seconds (the `time` passed to user forces and SDF colliders) */
	time = 0;
	/**
	* Adds a force written in TSL: fn(position, velocity, time) returns an acceleration in m/s²
	* (vec3, tank space). Example: a vortex, `(p) => vec3(p.z.sub(0.5).negate(), 0, p.x.sub(1)).mul(4)`.
	* Needs the TSL solver. Recompiles the solver kernels; returns fn, for removeForce.
	*/
	addForce(fn) {
		this.needTsl("addForce").forces.push(fn);
		this.tsl.rebuild();
		return fn;
	}
	/**
	* A pump: water inside a cylinder (from `position` along `direction`, `radius` wide, `length`
	* long; tank space) is driven towards `speed` m/s along `direction`. `gain` (1/s, default 30)
	* sets how fast it gets there. Change jet.speed.value / jet.position.value per frame; jet.remove()
	* takes it out. Needs the TSL solver.
	*/
	addJet(o) {
		const dir = new Vector3(...o.direction ?? [
			0,
			1,
			0
		]).normalize();
		const jet = {
			position: uniform$5(new Vector3(...o.position)),
			direction: uniform$5(dir),
			radius: uniform$5(o.radius ?? .07),
			length: uniform$5(o.length ?? .25),
			speed: uniform$5(o.speed ?? 3),
			gain: uniform$5(o.gain ?? 30)
		};
		const J = jet;
		const fn = (p, v) => {
			const rel = p.sub(J.position), along = rel.dot(J.direction);
			const radial = rel.sub(J.direction.mul(along)).length();
			const inJet = along.greaterThan(0).and(along.lessThan(J.length)).and(radial.lessThan(J.radius));
			const push = J.speed.sub(v.dot(J.direction)).max(0).mul(J.gain);
			return J.direction.mul(inJet.select(push, float$5(0)));
		};
		this.addForce(fn);
		jet.remove = () => this.removeForce(fn);
		return jet;
	}
	removeForce(fn) {
		const t = this.needTsl("removeForce");
		const k = t.forces.indexOf(fn);
		if (k >= 0) {
			t.forces.splice(k, 1);
			t.rebuild();
		}
	}
	/**
	* Adds a collider given as a signed distance function in TSL: fn(position, time) returns the
	* distance in metres (tank space, negative inside). Particles are pushed out along its gradient.
	* Needs the TSL solver. Recompiles the solver kernels; returns fn, for removeSdfCollider.
	*/
	addSdfCollider(fn) {
		this.needTsl("addSdfCollider").sdfs.push(fn);
		this.tsl.rebuild();
		return fn;
	}
	removeSdfCollider(fn) {
		const t = this.needTsl("removeSdfCollider");
		const k = t.sdfs.indexOf(fn);
		if (k >= 0) {
			t.sdfs.splice(k, 1);
			t.rebuild();
		}
	}
	needTsl(what) {
		if (!this.tsl) throw new Error(`${what} needs the TSL solver (FluidSimulation.create with solver: 'tsl', the default)`);
		return this.tsl;
	}
	removeCollider(c) {
		this.colliders = this.colliders.filter((x) => x !== c);
	}
	add(c) {
		if (this.colliders.length >= 16) throw new Error(`at most 16 colliders`);
		this.colliders.push(c);
		return c;
	}
	syncColliders() {
		const toTank = new Matrix4();
		const tq = new Quaternion();
		if (this.frame) {
			this.frame.updateWorldMatrix(true, false);
			toTank.copy(this.frame.matrixWorld).invert();
			this.frame.getWorldQuaternion(tq);
		}
		const g = this.gravity.clone().applyQuaternion(tq.clone().invert());
		this.sim.gravity = [
			g.x,
			g.y,
			g.z
		];
		const p = new Vector3(), q = new Quaternion(), sc = new Vector3(), tsc = new Vector3(1, 1, 1);
		if (this.frame) this.frame.getWorldScale(tsc);
		this.sim.colliders = this.colliders.map((c) => {
			c.object.updateWorldMatrix(true, false);
			c.object.matrixWorld.decompose(p, q, sc);
			p.applyMatrix4(toTank);
			q.premultiply(tq.clone().invert());
			const f = /* @__PURE__ */ new Float32Array(12);
			f.set([
				p.x,
				p.y,
				p.z,
				c.kind === "sphere" ? 1 : 2
			], 0);
			if (c.kind === "sphere") f[4] = c.size.x / tsc.x;
			else f.set([
				.5 * c.size.x * sc.x / tsc.x,
				.5 * c.size.y * sc.y / tsc.y,
				.5 * c.size.z * sc.z / tsc.z
			], 4);
			f.set([
				q.x,
				q.y,
				q.z,
				q.w
			], 8);
			return f;
		});
	}
	reset() {
		this.sim.reset();
		this.copyOut();
		this.time = 0;
	}
	/** Advance by dt seconds (one frame; split into `substeps`). Call before renderer.render(). */
	step(dt = 1 / 60) {
		if (this.paused) return;
		this.syncColliders();
		this.sim.writeParams([
			0,
			0,
			0
		], [
			0,
			0,
			0
		], 0, Math.min(dt, 1 / 30));
		this.time += Math.min(dt, 1 / 30);
		if (this.tsl) this.tsl.time.value = this.time;
		if (this.tsl && (this.tslKernels.size || !this.sim.hasWgsl)) {
			this.stepMixed();
			return;
		}
		const enc = this.device.createCommandEncoder({ label: "fluid.step" });
		const ts = this.profiler?.slot("sim");
		const pass = enc.beginComputePass({
			label: "fluid.sim",
			...ts ? { timestampWrites: ts } : {}
		});
		this.sim.encode(pass);
		pass.end();
		if (this.target !== this.sim.buffers.pos) {
			enc.copyBufferToBuffer(this.sim.buffers.pos, 0, this.target, 0, this.count * 16);
			enc.copyBufferToBuffer(this.sim.buffers.foam, 0, this.foamTarget, 0, this.count * 4);
		}
		this.device.queue.submit([enc.finish()]);
	}
	/**
	* TSL mode: each run of WGSL kernels is one compute pass and submission, each run of TSL kernels
	* one renderer.compute([...]) call (one pass, its own submission). Queue order keeps them in
	* sequence; with every kernel in TSL a frame is a single renderer.compute() call.
	*/
	stepMixed() {
		const tsl = this.tsl, r = this.renderer;
		tsl.syncParams();
		let enc = null, pass = null;
		let nodes = [];
		const flushWgsl = () => {
			if (!enc) return;
			pass.end();
			this.device.queue.submit([enc.finish()]);
			enc = null;
			pass = null;
		};
		const flushTsl = () => {
			if (!nodes.length) return;
			r.compute(nodes);
			nodes = [];
			tsl.buffers.live = true;
		};
		for (const name of this.sim.schedule()) {
			if ((this.tslKernels.has(name) || !this.sim.hasWgsl) && tsl.kernels[name]) {
				flushWgsl();
				nodes.push(tsl.kernels[name]);
				continue;
			}
			flushTsl();
			if (!enc) {
				enc = this.device.createCommandEncoder({ label: "fluid.step" });
				pass = enc.beginComputePass({ label: "fluid.sim" });
			}
			this.sim.dispatch(pass, name);
		}
		flushWgsl();
		flushTsl();
	}
	copyOut(foam = false) {
		if (this.target === this.sim.buffers.pos) return;
		const enc = this.device.createCommandEncoder();
		enc.copyBufferToBuffer(this.sim.buffers.pos, 0, this.target, 0, this.count * 16);
		if (foam) enc.copyBufferToBuffer(this.sim.buffers.foam, 0, this.foamTarget, 0, this.count * 4);
		this.device.queue.submit([enc.finish()]);
	}
};
// src/spheres.ts
/**
* The simplest surface: one small lit sphere per particle, drawn by three.js itself, so depth,
* lights, shadows and sorting against the scene are three.js's. A debug and low-tier fallback,
* not the liquid look; that is the screen-space mesh (DESIGN.md, "Rendering").
*/
var FluidSpheres = class extends Mesh {
	constructor(fluid, radiusRel = .6, detail = 1) {
		const geo = new InstancedBufferGeometry().copy(new IcosahedronGeometry(1, detail));
		geo.instanceCount = fluid.count;
		const mat = new MeshPhysicalNodeMaterial({
			color: 3112912,
			roughness: .15,
			metalness: 0,
			clearcoat: 1
		});
		const p = storage$4(fluid.positions, "vec4", fluid.count).toReadOnly().element(instanceIndex$2);
		mat.positionNode = positionLocal.mul(radiusRel * fluid.spacing).add(vec3$5(p.x, p.y, p.z));
		super(geo, mat);
		this.frustumCulled = false;
	}
};
// src/tslRaster.ts
var { Fn: Fn$2, If: If$2, Discard, float: float$3, uint: uint$2, int: int$2, vec2: vec2$3, vec3: vec3$3, vec4: vec4$3, uniform: uniform$3, storage: storage$2, attribute, varying: varying$1, instanceIndex, dot: dot$4, sqrt, clamp: clamp$2, exp: exp$1, abs: abs$2, select: select$2, determinant, mat2, dFdx, dFdy, min: min$3, max: max$2, mix: mix$2 } = TSL;
var CORNERS = new Float32Array([
	-1,
	-1,
	1,
	-1,
	1,
	1,
	-1,
	-1,
	1,
	1,
	-1,
	1
]);
function quads(count) {
	const g = new InstancedBufferGeometry();
	g.setAttribute("corner", new BufferAttribute(CORNERS, 2));
	g.setAttribute("position", new BufferAttribute(/* @__PURE__ */ new Float32Array(18), 3));
	g.instanceCount = count;
	return g;
}
function mesh(g, m) {
	const o = new Mesh(g, m);
	o.frustumCulled = false;
	return o;
}
var additive = (m) => {
	m.blending = CustomBlending;
	m.blendSrc = m.blendDst = m.blendSrcAlpha = m.blendDstAlpha = OneFactor;
	m.transparent = true;
	m.depthTest = m.depthWrite = false;
};
/** an off-screen camera: the materials' vertex nodes set clip space themselves */
var passCamera = new OrthographicCamera();
/** sphere depth (r32float + depth32float) and thickness (r16float, additive) of the particles */
var SpriteScenes = class {
	view = uniform$3(new Matrix4());
	proj = uniform$3(new Matrix4());
	radius = uniform$3(0);
	spray = uniform$3(.3);
	depthScene = new Scene();
	thickScene = new Scene();
	geo;
	constructor(pos, n) {
		const P = this;
		this.geo = quads(n);
		const q = storage$2(pos, "vec4", n).toReadOnly().element(instanceIndex);
		const uv = varying$1(attribute("corner", "vec2"), "vUv");
		const c = varying$1(P.view.mul(vec4$3(q.xyz, 1)).xyz, "vCenter");
		const clipPos = Fn$2(() => {
			const out = vec4$3(2, 2, 2, 1).toVar();
			If$2(q.w.greaterThanEqual(P.spray), () => {
				const p = P.view.mul(vec4$3(q.xyz, 1)).xyz.add(vec3$3(attribute("corner", "vec2").mul(P.radius), 0));
				out.assign(P.proj.mul(vec4$3(p, 1)));
			});
			return out;
		})();
		const r2 = dot$4(uv, uv);
		const mk = () => {
			const m = new NodeMaterial();
			m.vertexNode = clipPos;
			m.side = DoubleSide;
			return m;
		};
		const md = mk();
		md.fragmentNode = Fn$2(() => {
			If$2(r2.greaterThan(1), () => {
				Discard();
			});
			const nn = vec3$3(uv, sqrt(float$3(1).sub(r2)));
			return vec4$3(c.add(nn.mul(P.radius)).z.negate(), 0, 0, 1);
		})();
		md.depthNode = Fn$2(() => {
			const nn = vec3$3(uv, sqrt(float$3(1).sub(r2)));
			const clip = P.proj.mul(vec4$3(c.add(nn.mul(P.radius)), 1));
			return clip.z.div(clip.w);
		})();
		md.depthFunc = LessDepth;
		md.blending = NoBlending;
		this.depthScene.add(mesh(this.geo, md));
		const mt = mk();
		mt.fragmentNode = Fn$2(() => {
			If$2(r2.greaterThan(1), () => {
				Discard();
			});
			return vec4$3(sqrt(float$3(1).sub(r2)).mul(2).mul(P.radius), 0, 0, 1);
		})();
		additive(mt);
		this.thickScene.add(mesh(this.geo, mt));
	}
};
/** caustics: light depth map (depth only) and photon splats (additive into the floor map) */
var CausticScenes = class {
	L = uniform$3(new Vector3());
	u = uniform$3(new Vector3());
	v = uniform$3(new Vector3());
	box = uniform$3(new Vector3());
	o = uniform$3(new Vector2());
	ext = uniform$3(new Vector2());
	fsize = uniform$3(new Vector2());
	radius = uniform$3(0);
	sMax = uniform$3(0);
	sRange = uniform$3(1);
	spray = uniform$3(.3);
	splat = uniform$3(1);
	/** mirror the particles in x / z (1) so the light always comes from +x, +z (see Caustics.setLight) */
	flip = uniform$3(new Vector2());
	nx = uniform$3(0, "uint");
	ny = uniform$3(0, "uint");
	depthScene = new Scene();
	splatScene = new Scene();
	meshScene = new Scene();
	constructor(pos, n, zs, hitsAttr, nodes) {
		const P = this;
		const EMPTY = -1e9;
		{
			const q0 = storage$2(pos, "vec4", n).toReadOnly().element(instanceIndex);
			const q = vec4$3(mix$2(q0.x, P.box.x.sub(q0.x), P.flip.x), q0.y, mix$2(q0.z, P.box.z.sub(q0.z), P.flip.y), q0.w);
			const corner = attribute("corner", "vec2");
			const uv = varying$1(corner, "vUv");
			const s = varying$1(dot$4(q.xyz, P.L), "vS");
			const m = new NodeMaterial();
			m.vertexNode = Fn$2(() => {
				const out = vec4$3(2, 2, 2, 1).toVar();
				If$2(q.w.greaterThanEqual(P.spray), () => {
					const t = vec2$3(dot$4(q.xyz, P.u), dot$4(q.xyz, P.v)).add(corner.mul(P.radius)).sub(P.o).div(P.ext);
					out.assign(vec4$3(t.x.mul(2).sub(1), float$3(1).sub(t.y.mul(2)), .5, 1));
				});
				return out;
			})();
			m.fragmentNode = vec4$3(0);
			m.depthNode = Fn$2(() => {
				const d2 = dot$4(uv, uv);
				If$2(d2.greaterThan(1), () => {
					Discard();
				});
				const ss = s.add(P.radius.mul(sqrt(float$3(1).sub(d2))));
				return clamp$2(P.sMax.sub(ss).div(P.sRange), 0, 1);
			})();
			m.depthFunc = LessDepth;
			m.blending = NoBlending;
			m.side = DoubleSide;
			m.colorWrite = false;
			this.depthScene.add(mesh(quads(n), m));
		}
		const nn = nodes[0] * nodes[1];
		const zb = storage$2(zs, "float", nn).toReadOnly();
		const hb = storage$2(hitsAttr, "vec4", nn).toReadOnly();
		const inGrid = (i, j) => i.greaterThanEqual(0).and(j.greaterThanEqual(0)).and(i.lessThan(int$2(P.nx))).and(j.lessThan(int$2(P.ny)));
		const idx = (i, j) => uint$2(j).mul(P.nx).add(uint$2(i));
		const zAt = (i, j) => select$2(inGrid(i, j), zb.element(select$2(inGrid(i, j), idx(i, j), uint$2(0))), float$3(EMPTY));
		const hit = (i, j) => hb.element(idx(i, j));
		const fold = (f, t) => {
			const sx = select$2(f.x.lessThan(0).and(t.x.lessThan(0)), f.x.div(t.x), float$3(0)).toVar();
			const sz = select$2(f.y.lessThan(0).and(t.z.lessThan(0)), f.y.div(t.z), float$3(0)).toVar();
			const s = max$2(sx, sz).toVar();
			const out = vec2$3(f).toVar();
			If$2(s.greaterThan(0), () => {
				const q = vec3$3(f.x, 0, f.y).sub(t.mul(s)).toVar();
				If$2(sx.greaterThanEqual(sz), () => {
					out.assign(vec2$3(q.y.negate(), q.z));
				}).Else(() => {
					out.assign(vec2$3(q.x, q.y.negate()));
				});
			});
			return out;
		};
		const foldStraight = (f) => fold(f, P.L.negate());
		const toClip = (xz) => {
			const t = xz.add(P.box.y).div(P.box.xz.add(P.box.y));
			return vec4$3(t.x.mul(2).sub(1), float$3(1).sub(t.y.mul(2)), 0, 1);
		};
		{
			const corner = attribute("corner", "vec2");
			const ii = instanceIndex;
			const i = int$2(ii.mod(P.nx)), j = int$2(ii.div(P.nx));
			const land = (a, b) => {
				const h = hit(a, b);
				return select$2(zAt(a, b).greaterThan(EMPTY), h.xy, foldStraight(h.zw));
			};
			const vals = Fn$2(() => {
				const h = hit(i, j).toVar();
				const p = land(i, j).toVar();
				const ex = select$2(i.add(1).lessThan(int$2(P.nx)), hit(i.add(1), j).zw, hit(i.sub(1), j).zw);
				const ey = select$2(j.add(1).lessThan(int$2(P.ny)), hit(i, j.add(1)).zw, hit(i, j.sub(1)).zw);
				const px = P.fsize.div(P.box.xz.add(P.box.y));
				const cellArea = abs$2(determinant(mat2(ex.sub(h.zw).mul(px), ey.sub(h.zw).mul(px)))).toVar();
				const i1 = select$2(i.add(1).lessThan(int$2(P.nx)), i.add(1), i.sub(1)), j1 = select$2(j.add(1).lessThan(int$2(P.ny)), j.add(1), j.sub(1));
				const landArea = abs$2(determinant(mat2(land(i1, j).sub(p).mul(px), land(i, j1).sub(p).mul(px))));
				return vec4$3(p, cellArea, P.splat.mul(clamp$2(sqrt(landArea.div(max$2(cellArea, 1e-6))), .5, 2.5)).toVar());
			})();
			const vv = varying$1(vals, "vSplat");
			vv.w.mul(3);
			const m = new NodeMaterial();
			m.vertexNode = Fn$2(() => {
				return vec4$3(toClip(vals.xy).xy.add(corner.mul(vals.w.mul(3)).div(P.fsize).mul(2)), 0, 1);
			})();
			const d = varying$1(corner.mul(vals.w.mul(3)), "vD");
			m.fragmentNode = Fn$2(() => {
				const s2 = vv.w.mul(vv.w);
				const w = exp$1(dot$4(d, d).negate().div(s2.mul(2))).div(s2.mul(6.2831853));
				return vec4$3(vv.z.mul(w), 0, 0, 0);
			})();
			additive(m);
			m.side = DoubleSide;
			this.splatScene.add(mesh(quads(nn), m));
		}
		{
			const cells = (nodes[0] - 1) * (nodes[1] - 1);
			const g = new BufferGeometry();
			g.setAttribute("position", new BufferAttribute(new Float32Array(cells * 6 * 3), 3));
			const vi = TSL.vertexIndex;
			const m = new NodeMaterial();
			const vals = Fn$2(() => {
				const tri = vi.div(3), corner = vi.mod(3), cellIdx = tri.div(2);
				const ci = int$2(cellIdx.mod(P.nx.sub(1))), cj = int$2(cellIdx.div(P.nx.sub(1)));
				const odd = tri.mod(2).equal(1);
				const ox0 = select$2(odd, int$2(1), int$2(0)), oy0 = int$2(0);
				const ox1 = int$2(1), oy1 = select$2(odd, int$2(1), int$2(0));
				const ox2 = int$2(0), oy2 = int$2(1);
				const z0 = zAt(ci.add(ox0), cj.add(oy0)).toVar(), z1 = zAt(ci.add(ox1), cj.add(oy1)).toVar(), z2 = zAt(ci.add(ox2), cj.add(oy2)).toVar();
				const water = z0.greaterThan(EMPTY).and(z1.greaterThan(EMPTY)).and(z2.greaterThan(EMPTY)).and(abs$2(z0.sub(z1)).lessThan(P.radius.mul(4))).and(abs$2(z1.sub(z2)).lessThan(P.radius.mul(4))).and(abs$2(z2.sub(z0)).lessThan(P.radius.mul(4)));
				const ox = select$2(corner.equal(0), ox0, select$2(corner.equal(1), ox1, ox2));
				const oy = select$2(corner.equal(0), oy0, select$2(corner.equal(1), oy1, oy2));
				const h = hit(ci.add(ox), cj.add(oy)).toVar();
				const nw = select$2(water, h.xy, foldStraight(h.zw));
				return vec4$3(h.zw, nw);
			})();
			m.vertexNode = toClip(vals.zw);
			const v = varying$1(vals, "vMesh");
			m.fragmentNode = Fn$2(() => {
				const a0 = abs$2(determinant(mat2(dFdx(v.xy), dFdy(v.xy))));
				const a1 = abs$2(determinant(mat2(dFdx(v.zw), dFdy(v.zw))));
				return vec4$3(min$3(a0.div(max$2(a1, 1e-12)), 12), 0, 0, 0);
			})();
			additive(m);
			m.side = DoubleSide;
			this.meshScene.add(mesh(g, m));
		}
	}
};
// src/shaders/render.ts
var COMMON = `
struct Cam {
  view: mat4x4f,
  proj: mat4x4f,
  invView: mat4x4f,
  eye: vec3f, radius: f32,
  boxSize: vec3f, mode: f32,
  lightDir: vec3f, thicknessScale: f32,
  absorb: vec3f, refractScale: f32,
  size: vec2f, focal: vec2f,
  filterRadius: f32, filterFalloff: f32, maxFilterPx: f32, filterMode: f32,
  lightDirView: vec3f, camDist: f32,
  nrfThreshold: f32, nrfClamp: f32, thickBlurPx: f32, sprayDensity: f32,
  normalSource: f32, caustics: f32, foam: f32, anisoScale: f32, // caustics: strength of the floor caustic map (0 = off); foam: 0/1; anisoScale: ellipsoid sprite size
  obstacle: vec4f, // sphere obstacle in the tank: centre, radius (0 = none)
  cfEdge: f32, _p0: f32, _p1: f32, _p2: f32, // cfEdge 1: curvature flow mirrors across slope-relative edges
}
@group(0) @binding(0) var<uniform> cam: Cam;

fn env(d: vec3f) -> vec3f {
  let up = max(d.y, 0.0);
  let sky = mix(vec3f(0.80, 0.86, 0.92), vec3f(0.22, 0.42, 0.78), pow(up, 0.6));
  let gnd = vec3f(0.32, 0.30, 0.27);
  var c = mix(gnd, sky, smoothstep(-0.03, 0.03, d.y));
  let s = max(dot(d, cam.lightDir), 0.0);
  c += vec3f(1.0, 0.95, 0.85) * (pow(s, 900.0) * 8.0 + pow(s, 12.0) * 0.18);
  return c;
}

struct FsIn { @builtin(position) pos: vec4f }
@vertex fn vsTri(@builtin(vertex_index) vi: u32) -> FsIn {
  let p = vec2f(f32((vi << 1u) & 2u), f32(vi & 2u));
  return FsIn(vec4f(p * 2.0 - 1.0, 0.0, 1.0));
}

// view-space position from pixel and linear eye depth
fn viewPos(px: vec2i, z: f32) -> vec3f {
  let ndc = vec2f((f32(px.x) + 0.5) / cam.size.x * 2.0 - 1.0, 1.0 - (f32(px.y) + 0.5) / cam.size.y * 2.0);
  return vec3f(ndc.x * z / cam.focal.x, ndc.y * z / cam.focal.y, -z);
}
`;
var PARTICLE_WGSL = `${COMMON}
@group(0) @binding(1) var<storage, read> particles: array<vec4f>;
struct PV { @builtin(position) pos: vec4f, @location(0) uv: vec2f, @location(1) center: vec3f }
@vertex fn vsParticle(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> PV {
  var corners = array<vec2f, 6>(vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0),
                                vec2f(-1.0, -1.0), vec2f(1.0, 1.0), vec2f(-1.0, 1.0));
  let uv = corners[vi];
  let q = particles[ii];
  let c = (cam.view * vec4f(q.xyz, 1.0)).xyz;
  // spray (density ratio below the threshold) is not part of the surface: cull the quad
  if (q.w < cam.sprayDensity) { return PV(vec4f(2.0, 2.0, 2.0, 1.0), uv, c); }
  let p = c + vec3f(uv * cam.radius, 0.0);
  return PV(cam.proj * vec4f(p, 1.0), uv, c);
}
struct DepthOut { @location(0) depth: f32, @builtin(frag_depth) fragDepth: f32 }
@fragment fn fsDepth(in: PV) -> DepthOut {
  let r2 = dot(in.uv, in.uv);
  if (r2 > 1.0) { discard; }
  let n = vec3f(in.uv, sqrt(1.0 - r2));
  let p = in.center + n * cam.radius;
  let clip = cam.proj * vec4f(p, 1.0);
  return DepthOut(-p.z, clip.z / clip.w);
}
@fragment fn fsThickness(in: PV) -> @location(0) f32 {
  let r2 = dot(in.uv, in.uv);
  if (r2 > 1.0) { discard; }
  return 2.0 * sqrt(1.0 - r2) * cam.radius * cam.thicknessScale;
}

// Spray: the isolated particles culled above, drawn as small soft droplets over the composite.
// Occlusion is tested by hand against the scene depth and the raw fluid depth (no depth attachment).
@group(0) @binding(2) var sceneDepth: texture_depth_2d;
@group(0) @binding(3) var fluidDepth: texture_2d<f32>;
struct SV { @builtin(position) pos: vec4f, @location(0) uv: vec2f, @location(1) center: vec3f, @location(2) a: f32 }
@vertex fn vsSpray(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> SV {
  var corners = array<vec2f, 6>(vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0),
                                vec2f(-1.0, -1.0), vec2f(1.0, 1.0), vec2f(-1.0, 1.0));
  let uv = corners[vi];
  let q = particles[ii];
  let c = (cam.view * vec4f(q.xyz, 1.0)).xyz;
  if (q.w >= cam.sprayDensity) { return SV(vec4f(2.0, 2.0, 2.0, 1.0), uv, c, 0.0); }
  let p = c + vec3f(uv * cam.radius * 0.45, 0.0);
  // sparser = more transparent, so lone stragglers read as fine mist rather than snowballs
  let a = 0.2 + 0.4 * clamp(q.w / cam.sprayDensity, 0.0, 1.0);
  return SV(cam.proj * vec4f(p, 1.0), uv, c, a);
}
@fragment fn fsSpray(in: SV) -> @location(0) vec4f {
  let r2 = dot(in.uv, in.uv);
  if (r2 > 1.0) { discard; }
  let px = vec2i(in.pos.xy);
  let clip = cam.proj * vec4f(in.center, 1.0);
  if (clip.z / clip.w > textureLoad(sceneDepth, px, 0)) { discard; }
  let fz = textureLoad(fluidDepth, px, 0).r;
  // at or behind the surface: a straggler of the sheet, not airborne spray
  if (fz > 0.0 && -in.center.z > fz - cam.radius) { discard; }
  let n = vec3f(in.uv, sqrt(1.0 - r2));
  let lit = 0.75 + 0.25 * max(dot(n, cam.lightDirView), 0.0);
  return vec4f(vec3f(0.93, 0.96, 1.0) * lit, in.a * (1.0 - r2 * r2));
}

// Foam: particles with a foam amount (sim.ts, final) drawn as soft white patches where they lie at
// or just below the visible surface; deeper ones fade out.
@group(0) @binding(4) var<storage, read> foam: array<f32>;
const FOAM_SURF = vec2f(0.8, 0.95);
struct FV { @builtin(position) pos: vec4f, @location(0) uv: vec2f, @location(1) center: vec3f, @location(2) a: f32 }
@vertex fn vsFoam(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> FV {
  var corners = array<vec2f, 6>(vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0),
                                vec2f(-1.0, -1.0), vec2f(1.0, 1.0), vec2f(-1.0, 1.0));
  let uv = corners[vi];
  let q = particles[ii];
  // only near the free surface (density below the bulk: fewer neighbours); foam carried inside the
  // bulk (bubbles) stays hidden, else every face of the water turns white
  let a = smoothstep(0.2, 0.7, foam[ii]) * (1.0 - smoothstep(FOAM_SURF.x, FOAM_SURF.y, q.w)) * cam.foam;
  let c = (cam.view * vec4f(q.xyz, 1.0)).xyz;
  if (a <= 0.0 || q.w < cam.sprayDensity) { return FV(vec4f(2.0, 2.0, 2.0, 1.0), uv, c, 0.0); }
  let p = c + vec3f(uv * cam.radius * 3.2, 0.0);
  return FV(cam.proj * vec4f(p, 1.0), uv, c, a);
}
@fragment fn fsFoam(in: FV) -> @location(0) vec4f {
  let r2 = dot(in.uv, in.uv);
  if (r2 > 1.0) { discard; }
  let px = vec2i(in.pos.xy);
  // the depth buffer also holds the fluid spheres (incl. this particle's own): test a point in
  // front of them, so only scene geometry (walls, ball) occludes; the fluid is handled below
  let clip = cam.proj * vec4f(in.center + vec3f(0.0, 0.0, 3.0 * cam.radius), 1.0);
  if (clip.z / clip.w > textureLoad(sceneDepth, px, 0)) { discard; }
  let fz = textureLoad(fluidDepth, px, 0).r;
  var vis = 1.0;
  // depth below the front-most sphere at this pixel; the raw sphere depth is bumpy by about a
  // radius, so the first radius counts as "at the surface" (else foam shows only between spheres)
  if (fz > 0.0) { vis = 1.0 - smoothstep(cam.radius, 4.0 * cam.radius, -in.center.z - cam.radius - fz); }
  let w = (1.0 - r2) * (1.0 - r2);
  return vec4f(vec3f(0.95, 0.97, 1.0), 0.35 * in.a * vis * w);
}`;
// src/shaders/ssm.ts
var SSM = `
struct Ssm { gw: u32, gh: u32, cell: f32, jump: f32, dir: vec2i, sil: f32, silW: f32 }
@group(0) @binding(1) var<uniform> ssm: Ssm;
fn nodeIdx(i: i32, j: i32) -> u32 { return u32(j) * ssm.gw + u32(i); }
fn inGrid(i: i32, j: i32) -> bool { return i >= 0 && j >= 0 && i < i32(ssm.gw) && j < i32(ssm.gh); }
// view-space position of node (i, j) at eye depth z (as viewPos, but at the node's pixel corner)
fn nodePos(i: i32, j: i32, z: f32) -> vec3f { return pixPos(vec2f(f32(i), f32(j)) * ssm.cell, z); }
fn pixPos(px: vec2f, z: f32) -> vec3f {
  let ndc = vec2f(px.x / cam.size.x * 2.0 - 1.0, 1.0 - px.y / cam.size.y * 2.0);
  return vec3f(ndc.x * z / cam.focal.x, ndc.y * z / cam.focal.y, -z);
}
// Continuity (the module declares zin, the node depths being read). A step counts as a break only
// if it is much larger than the local slope: the smaller one-sided step at either end. Smooth but
// steep (grazing) surfaces stay connected; silhouettes, where one side is flat, are cut.
fn zAt(i: i32, j: i32) -> f32 { if (!inGrid(i, j)) { return 0.0; } return zin[nodeIdx(i, j)]; }
fn slopeAt(i: i32, j: i32, d: vec2i) -> f32 {
  let z = zAt(i, j);
  let f = zAt(i + d.x, j + d.y); let b = zAt(i - d.x, j - d.y);
  var s = 1e9;
  if (f > 0.0) { s = min(s, abs(f - z)); }
  if (b > 0.0) { s = min(s, abs(b - z)); }
  return select(0.0, s, s < 1e8);
}
fn cont(a: vec2i, b: vec2i) -> bool {
  let za = zAt(a.x, a.y); let zb = zAt(b.x, b.y);
  if (za <= 0.0 || zb <= 0.0) { return false; }
  let d = b - a;
  return abs(zb - za) <= ssm.jump + 1.5 * max(slopeAt(a.x, a.y, d), slopeAt(b.x, b.y, d));
}
// Cell (ci, cj): corners k = 0..3 at (0,0) (1,0) (1,1) (0,1); edge k runs from corner k to k+1.
// Silhouette nodes live per node: .xy on its +x edge, .zw on its +y edge (pixel coordinates).
fn cornerOf(k: u32) -> vec2i { return array<vec2i, 4>(vec2i(0, 0), vec2i(1, 0), vec2i(1, 1), vec2i(0, 1))[k & 3u]; }
fn filledC(c: vec2i, k: u32) -> bool { let p = c + cornerOf(k); return zAt(p.x, p.y) > 0.0; }
// node and component holding edge k of cell c
fn edgeSlot(c: vec2i, k: u32) -> vec3i {
  switch (k & 3u) {
    case 0u: { return vec3i(c, 0); }
    case 1u: { return vec3i(c + vec2i(1, 0), 1); }
    case 2u: { return vec3i(c + vec2i(0, 1), 0); }
    default: { return vec3i(c, 1); }
  }
}
fn hasCross(c: vec2i, k: u32) -> bool { return filledC(c, k) != filledC(c, k + 1u); }`;
var SSM_COMPUTE_WGSL = `${COMMON}
${SSM}
@group(0) @binding(2) var depthRaw: texture_2d<f32>;
@group(0) @binding(3) var<storage, read> zin: array<f32>;
@group(0) @binding(4) var<storage, read_write> zout: array<f32>;
@group(0) @binding(5) var<storage, read_write> nout: array<vec4f>;
@group(0) @binding(6) var<storage, read_write> silOut: array<vec4f>;
@group(0) @binding(7) var<storage, read> silIn: array<vec4f>;

// 1. front-most depth of the pixels around the node
@compute @workgroup_size(8, 8)
fn init(@builtin(global_invocation_id) g: vec3u) {
  if (g.x >= ssm.gw || g.y >= ssm.gh) { return; }
  let c = vec2i(vec2f(g.xy) * ssm.cell);
  let r = i32(ceil(ssm.cell * 0.5));
  let dims = vec2i(textureDimensions(depthRaw)) - vec2i(1);
  var z = 1e9;
  for (var y = -r; y < r; y++) {
    for (var x = -r; x < r; x++) {
      let d = textureLoad(depthRaw, clamp(c + vec2i(x, y), vec2i(0), dims), 0).r;
      if (d > 0.0) { z = min(z, d); }
    }
  }
  zout[nodeIdx(i32(g.x), i32(g.y))] = select(0.0, z, z < 1e8);
}

// 2. one binomial (1 4 6 4 1)/16 pass along ssm.dir; neighbours that are empty or more than
//    ssm.jump away in depth are left out (and the weights renormalised)
@compute @workgroup_size(8, 8)
fn smoothNodes(@builtin(global_invocation_id) g: vec3u) {
  if (g.x >= ssm.gw || g.y >= ssm.gh) { return; }
  let i = i32(g.x); let j = i32(g.y);
  let z = zin[nodeIdx(i, j)];
  if (z <= 0.0) { zout[nodeIdx(i, j)] = 0.0; return; }
  // binomial weights; walk outwards on each side and stop at the first break
  var s = 6.0 * z; var ws = 6.0;
  for (var sgn = -1; sgn <= 1; sgn += 2) {
    let d = ssm.dir * sgn;
    let p1 = vec2i(i, j) + d;
    if (!cont(vec2i(i, j), p1)) { continue; }
    s += 4.0 * zAt(p1.x, p1.y); ws += 4.0;
    let p2 = p1 + d;
    if (!cont(p1, p2)) { continue; }
    s += zAt(p2.x, p2.y); ws += 1.0;
  }
  zout[nodeIdx(i, j)] = s / ws;
}

// 3. node normals: per axis the one-sided difference with the smaller depth change
fn side(i: i32, j: i32, di: i32, dj: i32, z: f32) -> vec3f {
  let p = nodePos(i, j, z);
  let zf = zAt(i + di, j + dj); let zb = zAt(i - di, j - dj);
  let okF = cont(vec2i(i, j), vec2i(i + di, j + dj));
  let okB = cont(vec2i(i, j), vec2i(i - di, j - dj));
  if (okF && (!okB || abs(zf - z) <= abs(zb - z))) { return nodePos(i + di, j + dj, zf) - p; }
  if (okB) { return p - nodePos(i - di, j - dj, zb); }
  return vec3f(0.0);
}
@compute @workgroup_size(8, 8)
fn normals(@builtin(global_invocation_id) g: vec3u) {
  if (g.x >= ssm.gw || g.y >= ssm.gh) { return; }
  let i = i32(g.x); let j = i32(g.y);
  let z = zin[nodeIdx(i, j)];
  var n = vec3f(0.0, 0.0, 1.0);
  if (z > 0.0) {
    let dx = side(i, j, 1, 0, z);
    let dy = -side(i, j, 0, 1, z); // grid y runs down the screen, view y up
    let c = cross(dx, dy);
    if (dot(c, c) > 0.0) { n = normalize(c); }
  }
  nout[nodeIdx(i, j)] = vec4f(n, 0.0);
}
// 5a. silhouette nodes: walk from the filled node towards the empty one through the band of pixels
//     its init window covered, and stop after the last covered pixel
fn crossing(i: i32, j: i32, d: vec2i) -> vec2f {
  let za = zAt(i, j); let zb = zAt(i + d.x, j + d.y);
  let from_ = select(vec2i(i, j) + d, vec2i(i, j), za > 0.0);
  let dir = select(-d, d, za > 0.0);
  let o = vec2f(from_) * ssm.cell;
  let r = i32(ceil(ssm.cell * 0.5));
  let n = i32(ssm.cell);
  let perp = vec2i(abs(dir.y), abs(dir.x));
  let dims = vec2i(textureDimensions(depthRaw)) - vec2i(1);
  var last = 0.5;
  for (var t = 0; t < n; t++) {
    var hit = false;
    for (var q = -r; q < r; q++) {
      let p = vec2i(o) + dir * t + perp * q;
      if (textureLoad(depthRaw, clamp(p, vec2i(0), dims), 0).r > 0.0) { hit = true; }
    }
    if (hit) { last = f32(t) + 1.0; }
  }
  return o + vec2f(dir) * min(last, ssm.cell - 0.5);
}
@compute @workgroup_size(8, 8)
fn silInit(@builtin(global_invocation_id) g: vec3u) {
  if (g.x >= ssm.gw || g.y >= ssm.gh) { return; }
  let i = i32(g.x); let j = i32(g.y);
  var v = vec4f(0.0);
  let f = zAt(i, j) > 0.0;
  if (i + 1 < i32(ssm.gw) && f != (zAt(i + 1, j) > 0.0)) { v = vec4f(crossing(i, j, vec2i(1, 0)), v.zw); }
  if (j + 1 < i32(ssm.gh) && f != (zAt(i, j + 1) > 0.0)) { v = vec4f(v.xy, crossing(i, j, vec2i(0, 1))); }
  silOut[nodeIdx(i, j)] = v;
}

// 5b. silhouette smoothing: each silhouette node moves towards its two outline neighbours, the
//     silhouette nodes it is joined to in the two cells sharing its edge
fn silAt(c: vec2i, k: u32) -> vec2f {
  let e = edgeSlot(c, k);
  let v = silIn[nodeIdx(e.x, e.y)];
  return select(v.zw, v.xy, e.z == 0);
}
// outline neighbour of edge k inside cell c: across the run of empty corners next to it
fn partner(c: vec2i, k: u32, res: ptr<function, vec2f>) -> bool {
  if (!inGrid(c.x, c.y) || !inGrid(c.x + 1, c.y + 1)) { return false; }
  if (!filledC(c, k + 1u)) {
    for (var m = 1u; m < 4u; m++) { let e = (k + m) & 3u; if (hasCross(c, e)) { *res = silAt(c, e); return true; } }
  } else {
    for (var m = 1u; m < 4u; m++) { let e = (k + 4u - m) & 3u; if (hasCross(c, e)) { *res = silAt(c, e); return true; } }
  }
  return false;
}
fn smoothEdge(i: i32, j: i32, horiz: bool, p: vec2f) -> vec2f {
  // the +x edge of node (i, j) is edge 0 of cell (i, j) and edge 2 of cell (i, j-1);
  // the +y edge is edge 3 of cell (i, j) and edge 1 of cell (i-1, j)
  var a = vec2f(0.0); var b = vec2f(0.0);
  var okA = false; var okB = false;
  if (horiz) { okA = partner(vec2i(i, j), 0u, &a); okB = partner(vec2i(i, j - 1), 2u, &b); }
  else { okA = partner(vec2i(i, j), 3u, &a); okB = partner(vec2i(i - 1, j), 1u, &b); }
  if (!(okA && okB)) { return p; }
  return mix(p, 0.5 * (a + b), ssm.silW);
}
@compute @workgroup_size(8, 8)
fn silSmooth(@builtin(global_invocation_id) g: vec3u) {
  if (g.x >= ssm.gw || g.y >= ssm.gh) { return; }
  let i = i32(g.x); let j = i32(g.y);
  var v = silIn[nodeIdx(i, j)];
  let f = zAt(i, j) > 0.0;
  if (i + 1 < i32(ssm.gw) && f != (zAt(i + 1, j) > 0.0)) { v = vec4f(smoothEdge(i, j, true, v.xy), v.zw); }
  if (j + 1 < i32(ssm.gh) && f != (zAt(i, j + 1) > 0.0)) { v = vec4f(v.xy, smoothEdge(i, j, false, v.zw)); }
  silOut[nodeIdx(i, j)] = v;
}`;
var SSM_MESH_WGSL = `${COMMON}
${SSM}
@group(0) @binding(2) var<storage, read> zin: array<f32>;
@group(0) @binding(3) var<storage, read> nrm: array<vec4f>;
@group(0) @binding(4) var<storage, read> sil: array<vec4f>;
struct MV { @builtin(position) pos: vec4f, @location(0) vz: f32, @location(1) n: vec3f }
const NONE = MV(vec4f(2.0, 2.0, 2.0, 1.0), 0.0, vec3f(0.0));
fn emit(px: vec2f, z: f32, n: vec3f) -> MV { return MV(cam.proj * vec4f(pixPos(px, z), 1.0), z, n); }
// 12 vertices (4 triangles) per cell
@vertex fn vsMesh(@builtin(vertex_index) vi: u32) -> MV {
  let cellIdx = vi / 12u;
  let local = vi % 12u;
  let tri = local / 3u;
  let corner = local % 3u;
  let ci = i32(cellIdx % (ssm.gw - 1u));
  let cj = i32(cellIdx / (ssm.gw - 1u));
  let c = vec2i(ci, cj);
  var zq: array<f32, 4>;
  var nf = 0u;
  for (var k = 0u; k < 4u; k++) { let p = c + cornerOf(k); zq[k] = zAt(p.x, p.y); if (zq[k] > 0.0) { nf++; } }
  if (nf == 0u) { return NONE; }

  if (nf == 4u) {
    if (tri >= 2u) { return NONE; }
    // triangle 0: (0,0) (1,0) (0,1); triangle 1: (1,0) (1,1) (0,1)
    var o = array<vec2i, 3>(vec2i(0, 0), vec2i(1, 0), vec2i(0, 1));
    if (tri == 1u) { o = array<vec2i, 3>(vec2i(1, 0), vec2i(1, 1), vec2i(0, 1)); }
    var zs = array<f32, 3>(zAt(ci + o[0].x, cj + o[0].y), zAt(ci + o[1].x, cj + o[1].y), zAt(ci + o[2].x, cj + o[2].y));
    let a = ci + o[corner].x; let b = cj + o[corner].y;
    var zc = zs[corner];
    var nn = nrm[nodeIdx(a, b)].xyz;
    if (!(cont(c + o[0], c + o[1]) && cont(c + o[1], c + o[2]) && cont(c + o[2], c + o[0]))) {
      // inner silhouette: a nearer sheet ends over a farther surface. Instead of a crack (the
      // original inserts silhouette nodes here), extend the far surface under the near sheet's edge:
      // nodes joined to the far one keep their depth and normal, the near ones drop to the far node.
      var far = 0u;
      if (zs[1] > zs[far]) { far = 1u; }
      if (zs[2] > zs[far]) { far = 2u; }
      if (corner != far && !cont(c + o[corner], c + o[far])) {
        zc = zs[far];
        nn = nrm[nodeIdx(ci + o[far].x, cj + o[far].y)].xyz;
      }
    }
    return emit(vec2f(f32(a), f32(b)) * ssm.cell, zc, nn);
  }

  // outer silhouette: the cell's marching-squares polygon, fanned from its first point
  if (ssm.sil == 0.0) { return NONE; }
  var far = 0u;
  var broken = false;
  for (var k = 0u; k < 4u; k++) {
    if (zq[k] > zq[far]) { far = k; }
    for (var m = k + 1u; m < 4u; m++) {
      if (zq[k] > 0.0 && zq[m] > 0.0 && !cont(c + cornerOf(k), c + cornerOf(m))) { broken = true; }
    }
  }
  var pts: array<vec2f, 6>;
  var src: array<u32, 6>; // corner whose depth and normal the point takes
  var np = 0u;
  for (var k = 0u; k < 4u; k++) {
    if (zq[k] > 0.0) { pts[np] = vec2f(c + cornerOf(k)) * ssm.cell; src[np] = k; np++; }
    if (hasCross(c, k)) {
      let e = edgeSlot(c, k);
      let v = sil[nodeIdx(e.x, e.y)];
      pts[np] = select(v.zw, v.xy, e.z == 0);
      src[np] = select(k + 1u, k, zq[k] > 0.0) & 3u;
      np++;
    }
  }
  if (tri + 2u >= np) { return NONE; }
  let idx = select(select(tri + 2u, tri + 1u, corner == 1u), 0u, corner == 0u);
  var k = src[idx];
  if (broken && k != far && !cont(c + cornerOf(k), c + cornerOf(far))) { k = far; }
  let p = c + cornerOf(k);
  return emit(pts[idx], zq[k], nrm[nodeIdx(p.x, p.y)].xyz);
}
struct MO { @location(0) depth: f32, @location(1) normal: vec4f }
@fragment fn fsMesh(in: MV) -> MO { return MO(in.vz, vec4f(normalize(in.n), 1.0)); }`;
// src/tslSsm.ts
var { Fn: Fn$1, If: If$1, Loop: Loop$1, int: int$1, uint: uint$1, float: float$2, vec2: vec2$2, vec3: vec3$2, vec4: vec4$2, ivec2: ivec2$1, uniform: uniform$2, storage: storage$1, textureLoad: textureLoad$1, select: select$1, clamp: clamp$1, min: min$2, max: max$1, abs: abs$1, ceil: ceil$1, normalize: normalize$2, cross: cross$2, dot: dot$3, mix: mix$1, globalId: globalId$1 } = TSL;
var TslSsm = class {
	kernels = {};
	gw = uniform$2(0, "uint");
	gh = uniform$2(0, "uint");
	cell = uniform$2(4);
	jump = uniform$2(0);
	silW = uniform$2(.5);
	/** 1: split cells with a depth jump at exact crossing points (inner silhouettes, e.g. a waterline) */
	inner = uniform$2(1);
	sizeX = uniform$2(1);
	sizeY = uniform$2(1);
	focalX = uniform$2(1);
	focalY = uniform$2(1);
	/**
	* a: the node buffers as storage attributes (zA, zB, n, silA, silB), raw: the sphere depth as a
	* three.js texture (r32float), gw × gh nodes.
	*/
	constructor(a, raw, gw, gh) {
		const P = this;
		const nodes = gw * gh;
		const F = (name) => storage$1(a[name], "float", nodes);
		const V = (name) => storage$1(a[name], "vec4", nodes);
		const W = 8;
		const disp = (k) => k.compute([
			Math.ceil(gw / W),
			Math.ceil(gh / W),
			1
		], [
			W,
			W,
			1
		]);
		const helpers = (zin) => {
			const inGrid = (i, j) => i.greaterThanEqual(0).and(j.greaterThanEqual(0)).and(i.lessThan(int$1(P.gw))).and(j.lessThan(int$1(P.gh)));
			const idx = (i, j) => uint$1(j).mul(P.gw).add(uint$1(i));
			const zAt = (i, j) => select$1(inGrid(i, j), zin.element(select$1(inGrid(i, j), idx(i, j), uint$1(0))), float$2(0));
			const slopeAt = (i, j, dx, dy) => {
				const z = zAt(i, j).toVar();
				const f = zAt(i.add(dx), j.add(dy)).toVar(), b = zAt(i.sub(dx), j.sub(dy)).toVar();
				const s = float$2(1e9).toVar();
				If$1(f.greaterThan(0), () => {
					s.assign(min$2(s, abs$1(f.sub(z))));
				});
				If$1(b.greaterThan(0), () => {
					s.assign(min$2(s, abs$1(b.sub(z))));
				});
				return select$1(s.lessThan(1e8), s, float$2(0));
			};
			const cont = (ax, ay, bx, by) => {
				const za = zAt(ax, ay).toVar(), zb = zAt(bx, by).toVar();
				const dx = bx.sub(ax), dy = by.sub(ay);
				const ok = za.greaterThan(0).and(zb.greaterThan(0)).toVar();
				const r = ok.toVar();
				If$1(ok, () => {
					r.assign(abs$1(zb.sub(za)).lessThanEqual(P.jump.add(max$1(slopeAt(ax, ay, dx, dy), slopeAt(bx, by, dx, dy)).mul(1.5))));
				});
				return r;
			};
			return {
				inGrid,
				idx,
				zAt,
				cont
			};
		};
		const pixPos = (px, py, z) => {
			const nx = px.div(P.sizeX).mul(2).sub(1), ny = float$2(1).sub(py.div(P.sizeY).mul(2));
			return vec3$2(nx.mul(z).div(P.focalX), ny.mul(z).div(P.focalY), z.negate());
		};
		const nodePos = (i, j, z) => pixPos(float$2(i).mul(P.cell), float$2(j).mul(P.cell), z);
		const rawAt = (x, y) => {
			return textureLoad$1(raw, clamp$1(ivec2$1(x, y), ivec2$1(0, 0), ivec2$1(int$1(P.sizeX).sub(1), int$1(P.sizeY).sub(1))), int$1(0)).r;
		};
		{
			const zout = F("zA");
			this.kernels.init = disp(Fn$1(() => {
				const gx = globalId$1.x, gy = globalId$1.y;
				If$1(gx.lessThan(P.gw).and(gy.lessThan(P.gh)), () => {
					const cx = int$1(float$2(gx).mul(P.cell)), cy = int$1(float$2(gy).mul(P.cell));
					const r = int$1(ceil$1(P.cell.mul(.5))).toVar();
					const z = float$2(1e9).toVar();
					Loop$1({
						start: r.negate(),
						end: r,
						type: "int",
						name: "y"
					}, ({ y }) => {
						Loop$1({
							start: r.negate(),
							end: r,
							type: "int",
							name: "x"
						}, ({ x }) => {
							const d = rawAt(cx.add(x), cy.add(y)).toVar();
							If$1(d.greaterThan(0), () => {
								z.assign(min$2(z, d));
							});
						});
					});
					zout.element(gy.mul(P.gw).add(gx)).assign(select$1(z.lessThan(1e8), z, float$2(0)));
				});
			})());
		}
		const smooth = (src, dst, dx, dy) => {
			const zin = F(src), zout = F(dst);
			const H = helpers(zin);
			return disp(Fn$1(() => {
				const gx = globalId$1.x, gy = globalId$1.y;
				If$1(gx.lessThan(P.gw).and(gy.lessThan(P.gh)), () => {
					const i = int$1(gx).toVar(), j = int$1(gy).toVar();
					const o = H.idx(i, j);
					const z = zin.element(o).toVar();
					If$1(z.lessThanEqual(0), () => {
						zout.element(o).assign(0);
					}).Else(() => {
						const s = z.mul(6).toVar(), ws = float$2(6).toVar();
						for (const sgn of [-1, 1]) {
							const ddx = int$1(dx * sgn), ddy = int$1(dy * sgn);
							const p1x = i.add(ddx), p1y = j.add(ddy);
							If$1(H.cont(i, j, p1x, p1y), () => {
								s.addAssign(H.zAt(p1x, p1y).mul(4));
								ws.addAssign(4);
								const p2x = p1x.add(ddx), p2y = p1y.add(ddy);
								If$1(H.cont(p1x, p1y, p2x, p2y), () => {
									s.addAssign(H.zAt(p2x, p2y));
									ws.addAssign(1);
								});
							});
						}
						zout.element(o).assign(s.div(ws));
					});
				});
			})());
		};
		this.kernels.smoothX = smooth("zA", "zB", 1, 0);
		this.kernels.smoothY = smooth("zB", "zA", 0, 1);
		{
			const zin = F("zA"), nout = V("n");
			const H = helpers(zin);
			const side = (i, j, di, dj, z) => {
				const p = nodePos(i, j, z).toVar();
				const fi = i.add(di), fj = j.add(dj), bi = i.sub(di), bj = j.sub(dj);
				const zf = H.zAt(fi, fj).toVar(), zb = H.zAt(bi, bj).toVar();
				const okF = H.cont(i, j, fi, fj).toVar(), okB = H.cont(i, j, bi, bj).toVar();
				const out = vec3$2(0).toVar();
				If$1(okF.and(okB.not().or(abs$1(zf.sub(z)).lessThanEqual(abs$1(zb.sub(z))))), () => {
					out.assign(nodePos(fi, fj, zf).sub(p));
				}).ElseIf(okB, () => {
					out.assign(p.sub(nodePos(bi, bj, zb)));
				});
				return out;
			};
			this.kernels.normals = disp(Fn$1(() => {
				const gx = globalId$1.x, gy = globalId$1.y;
				If$1(gx.lessThan(P.gw).and(gy.lessThan(P.gh)), () => {
					const i = int$1(gx).toVar(), j = int$1(gy).toVar();
					const z = zin.element(H.idx(i, j)).toVar();
					const n = vec3$2(0, 0, 1).toVar();
					If$1(z.greaterThan(0), () => {
						const c = cross$2(side(i, j, 1, 0, z).toVar(), side(i, j, 0, 1, z).negate().toVar()).toVar();
						If$1(dot$3(c, c).greaterThan(0), () => {
							n.assign(normalize$2(c));
						});
					});
					nout.element(H.idx(i, j)).assign(vec4$2(n, 0));
				});
			})());
		}
		{
			const zin = F("zA"), sout = V("silA");
			const H = helpers(zin);
			const crossing = (i, j, dx, dy) => {
				const fa = H.zAt(i, j).toVar().greaterThan(0);
				const fromX = select$1(fa, i, i.add(dx)), fromY = select$1(fa, j, j.add(dy));
				const dirX = select$1(fa, int$1(dx), int$1(-dx)).toVar(), dirY = select$1(fa, int$1(dy), int$1(-dy)).toVar();
				const ox = float$2(fromX).mul(P.cell).toVar(), oy = float$2(fromY).mul(P.cell).toVar();
				const r = int$1(ceil$1(P.cell.mul(.5))).toVar();
				const n = int$1(P.cell).toVar();
				const perpX = abs$1(dirY), perpY = abs$1(dirX);
				const last = float$2(.5).toVar();
				Loop$1({
					start: int$1(0),
					end: n,
					type: "int",
					name: "t"
				}, ({ t }) => {
					const hit = TSL.bool(false).toVar();
					Loop$1({
						start: r.negate(),
						end: r,
						type: "int",
						name: "q"
					}, ({ q }) => {
						const px = int$1(ox).add(dirX.mul(t)).add(perpX.mul(q)), py = int$1(oy).add(dirY.mul(t)).add(perpY.mul(q));
						If$1(rawAt(px, py).greaterThan(0), () => {
							hit.assign(true);
						});
					});
					If$1(hit, () => {
						last.assign(float$2(t).add(1));
					});
				});
				const l = min$2(last, P.cell.sub(.5));
				return vec2$2(ox.add(float$2(dirX).mul(l)), oy.add(float$2(dirY).mul(l)));
			};
			const crossingIn = (i, j, dx, dy) => {
				const za = H.zAt(i, j).toVar(), zb = H.zAt(i.add(dx), j.add(dy)).toVar();
				const near = za.lessThanEqual(zb);
				const zn = select$1(near, za, zb), zf = select$1(near, zb, za);
				const fromX = select$1(near, i, i.add(dx)), fromY = select$1(near, j, j.add(dy));
				const dirX = select$1(near, int$1(dx), int$1(-dx)).toVar(), dirY = select$1(near, int$1(dy), int$1(-dy)).toVar();
				const ox = float$2(fromX).mul(P.cell).toVar(), oy = float$2(fromY).mul(P.cell).toVar();
				const n = int$1(P.cell).toVar();
				const r = int$1(ceil$1(P.cell.mul(.5))).toVar();
				const perpX = abs$1(dirY), perpY = abs$1(dirX);
				const sum = float$2(0).toVar();
				Loop$1({
					start: r.negate(),
					end: r,
					condition: "<=",
					type: "int",
					name: "q"
				}, ({ q }) => {
					const last = float$2(.5).toVar();
					const going = TSL.bool(true).toVar();
					Loop$1({
						start: int$1(1),
						end: n,
						type: "int",
						name: "t"
					}, ({ t }) => {
						const d = rawAt(int$1(ox).add(dirX.mul(t)).add(perpX.mul(q)), int$1(oy).add(dirY.mul(t)).add(perpY.mul(q))).toVar();
						If$1(going.and(d.greaterThan(0)).and(abs$1(d.sub(zn)).lessThan(abs$1(d.sub(zf)))), () => {
							last.assign(float$2(t).add(.5));
						}).Else(() => {
							going.assign(false);
						});
					});
					sum.addAssign(last);
				});
				const l = min$2(sum.div(float$2(r.mul(2).add(1))), P.cell.sub(.5));
				return vec2$2(ox.add(float$2(dirX).mul(l)), oy.add(float$2(dirY).mul(l)));
			};
			this.kernels.silInit = disp(Fn$1(() => {
				const gx = globalId$1.x, gy = globalId$1.y;
				If$1(gx.lessThan(P.gw).and(gy.lessThan(P.gh)), () => {
					const i = int$1(gx).toVar(), j = int$1(gy).toVar();
					const v = vec4$2(0).toVar();
					const f = H.zAt(i, j).greaterThan(0).toVar();
					If$1(i.add(1).lessThan(int$1(P.gw)).and(f.notEqual(H.zAt(i.add(1), j).greaterThan(0))), () => {
						v.assign(vec4$2(crossing(i, j, 1, 0), v.zw));
					});
					If$1(j.add(1).lessThan(int$1(P.gh)).and(f.notEqual(H.zAt(i, j.add(1)).greaterThan(0))), () => {
						v.assign(vec4$2(v.xy, crossing(i, j, 0, 1)));
					});
					If$1(P.inner.notEqual(0).and(f), () => {
						If$1(i.add(1).lessThan(int$1(P.gw)).and(H.zAt(i.add(1), j).greaterThan(0)).and(H.cont(i, j, i.add(1), j).not()), () => {
							v.assign(vec4$2(crossingIn(i, j, 1, 0), v.zw));
						});
						If$1(j.add(1).lessThan(int$1(P.gh)).and(H.zAt(i, j.add(1)).greaterThan(0)).and(H.cont(i, j, i, j.add(1)).not()), () => {
							v.assign(vec4$2(v.xy, crossingIn(i, j, 0, 1)));
						});
					});
					sout.element(H.idx(i, j)).assign(v);
				});
			})());
		}
		const silSmooth = (src, dst) => {
			const zin = F("zA"), sin = V(src), sout = V(dst);
			const H = helpers(zin);
			const CX = [
				0,
				1,
				1,
				0
			], CY = [
				0,
				0,
				1,
				1
			];
			const filledC = (cx, cy, k) => H.zAt(cx.add(CX[k & 3]), cy.add(CY[k & 3])).greaterThan(0);
			const hasCross = (cx, cy, k) => filledC(cx, cy, k).notEqual(filledC(cx, cy, k + 1));
			const silAt = (cx, cy, k) => {
				const ex = [
					0,
					1,
					0,
					0
				][k & 3], ey = [
					0,
					0,
					1,
					0
				][k & 3], comp = [
					0,
					1,
					0,
					1
				][k & 3];
				const v = sin.element(H.idx(cx.add(ex), cy.add(ey)));
				return comp === 0 ? v.xy : v.zw;
			};
			const partner = (cx, cy, k) => {
				const res = vec3$2(0).toVar();
				If$1(H.inGrid(cx, cy).and(H.inGrid(cx.add(1), cy.add(1))), () => {
					const done = TSL.bool(false).toVar();
					If$1(filledC(cx, cy, k + 1).not(), () => {
						for (let m = 1; m < 4; m++) {
							const e = k + m & 3;
							If$1(done.not().and(hasCross(cx, cy, e)), () => {
								res.assign(vec3$2(silAt(cx, cy, e), 1));
								done.assign(true);
							});
						}
					}).Else(() => {
						for (let m = 1; m < 4; m++) {
							const e = k + 4 - m & 3;
							If$1(done.not().and(hasCross(cx, cy, e)), () => {
								res.assign(vec3$2(silAt(cx, cy, e), 1));
								done.assign(true);
							});
						}
					});
				});
				return res;
			};
			const smoothEdge = (i, j, horiz, p) => {
				const a = (horiz ? partner(i, j, 0) : partner(i, j, 3)).toVar();
				const b = (horiz ? partner(i, j.sub(1), 2) : partner(i.sub(1), j, 1)).toVar();
				return select$1(a.z.greaterThan(0).and(b.z.greaterThan(0)), mix$1(p, a.xy.add(b.xy).mul(.5), P.silW), p);
			};
			return disp(Fn$1(() => {
				const gx = globalId$1.x, gy = globalId$1.y;
				If$1(gx.lessThan(P.gw).and(gy.lessThan(P.gh)), () => {
					const i = int$1(gx).toVar(), j = int$1(gy).toVar();
					const v = sin.element(H.idx(i, j)).toVar();
					const f = H.zAt(i, j).greaterThan(0).toVar();
					If$1(i.add(1).lessThan(int$1(P.gw)).and(f.notEqual(H.zAt(i.add(1), j).greaterThan(0))), () => {
						v.assign(vec4$2(smoothEdge(i, j, true, v.xy), v.zw));
					});
					If$1(j.add(1).lessThan(int$1(P.gh)).and(f.notEqual(H.zAt(i, j.add(1)).greaterThan(0))), () => {
						v.assign(vec4$2(v.xy, smoothEdge(i, j, false, v.zw)));
					});
					sout.element(H.idx(i, j)).assign(v);
				});
			})());
		};
		this.kernels.silAB = silSmooth("silA", "silB");
		this.kernels.silBA = silSmooth("silB", "silA");
	}
};
/**
* The bake (surface.ts BAKE_WGSL): one TSL compute invocation per mesh vertex runs the mesh vertex
* logic of SSM_MESH_WGSL (inner cells, inner silhouettes, marching-squares outer silhouettes) and
* writes tank-space positions and normals plus the averaged thickness into the mesh's attributes.
* Point lists are unrolled into variables (TSL has no dynamically indexed local arrays here).
*/
function buildBake(S, a, gw, gh, out, thick, U) {
	const T = TSL;
	const nodes = gw * gh;
	const zin = storage$1(a.zA, "float", nodes).toReadOnly();
	const nrm = storage$1(a.n, "vec4", nodes).toReadOnly();
	const sil = storage$1(a.silA, "vec4", nodes).toReadOnly();
	const oPos = storage$1(out.pos, "vec4", out.capacity), oNrm = storage$1(out.nrm, "vec4", out.capacity);
	const P = S;
	const inGrid = (i, j) => i.greaterThanEqual(0).and(j.greaterThanEqual(0)).and(i.lessThan(int$1(P.gw))).and(j.lessThan(int$1(P.gh)));
	const idx = (i, j) => uint$1(j).mul(P.gw).add(uint$1(i));
	const zAt = (i, j) => select$1(inGrid(i, j), zin.element(select$1(inGrid(i, j), idx(i, j), uint$1(0))), float$2(0));
	const slopeAt = (i, j, dx, dy) => {
		const z = zAt(i, j).toVar();
		const f = zAt(i.add(dx), j.add(dy)).toVar(), b = zAt(i.sub(dx), j.sub(dy)).toVar();
		const s = float$2(1e9).toVar();
		If$1(f.greaterThan(0), () => {
			s.assign(min$2(s, abs$1(f.sub(z))));
		});
		If$1(b.greaterThan(0), () => {
			s.assign(min$2(s, abs$1(b.sub(z))));
		});
		return select$1(s.lessThan(1e8), s, float$2(0));
	};
	const cont = (ax, ay, bx, by) => {
		const za = zAt(ax, ay).toVar(), zb = zAt(bx, by).toVar();
		const r = za.greaterThan(0).and(zb.greaterThan(0)).toVar();
		If$1(r, () => {
			r.assign(abs$1(zb.sub(za)).lessThanEqual(P.jump.add(max$1(slopeAt(ax, ay, bx.sub(ax), by.sub(ay)), slopeAt(bx, by, bx.sub(ax), by.sub(ay))).mul(1.5))));
		});
		return r;
	};
	const CXs = [
		0,
		1,
		1,
		0
	], CYs = [
		0,
		0,
		1,
		1
	];
	const cX = (k) => select$1(k.equal(1).or(k.equal(2)), int$1(1), int$1(0));
	const cY = (k) => select$1(k.greaterThanEqual(2), int$1(1), int$1(0));
	const pixPos = (px, py, z) => {
		const nx = px.div(P.sizeX).mul(2).sub(1), ny = float$2(1).sub(py.div(P.sizeY).mul(2));
		return vec3$2(nx.mul(z).div(P.focalX), ny.mul(z).div(P.focalY), z.negate());
	};
	return Fn$1(() => {
		const vi0 = T.instanceIndex;
		If$1(vi0.lessThan(U.nVerts), () => {
			const corner0 = vi0.mod(3);
			const vi = vi0.sub(corner0).add(select$1(corner0.equal(0), uint$1(0), select$1(corner0.equal(1), uint$1(2), uint$1(1)))).toVar();
			const px = float$2(0).toVar(), py = float$2(0).toVar(), zc = float$2(0).toVar(), nn = vec3$2(0).toVar();
			const cellIdx = vi.div(12), local = vi.mod(12), tri = local.div(3).toVar(), corner = local.mod(3).toVar();
			const ci = int$1(cellIdx.mod(P.gw.sub(1))).toVar(), cj = int$1(cellIdx.div(P.gw.sub(1))).toVar();
			const zq = [
				0,
				1,
				2,
				3
			].map((k) => zAt(ci.add(CXs[k]), cj.add(CYs[k])).toVar());
			const nf = uint$1(0).toVar();
			for (const z of zq) If$1(z.greaterThan(0), () => {
				nf.addAssign(1);
			});
			const zmin = min$2(min$2(zq[0], zq[1]), min$2(zq[2], zq[3])).toVar(), zmax = max$1(max$1(zq[0], zq[1]), max$1(zq[2], zq[3])).toVar();
			const mid = zmin.add(zmax).mul(.5).toVar();
			const inn = [
				0,
				1,
				2,
				3
			].map((k) => zq[k].lessThan(mid).toVar());
			const nin = uint$1(0).toVar();
			If$1(nf.equal(4).and(P.inner.notEqual(0)), () => {
				for (let k = 0; k < 4; k++) If$1(inn[k], () => {
					nin.addAssign(1);
				});
			});
			const diagonal = nin.equal(2).and(inn[0].and(inn[2]).or(inn[0].not().and(inn[2].not())));
			const edgesOk = TSL.bool(true).toVar();
			for (let k = 0; k < 4; k++) {
				const k1 = k + 1 & 3;
				If$1(inn[k].and(inn[k1].not()).or(inn[k].not().and(inn[k1])).and(cont(ci.add(CXs[k]), cj.add(CYs[k]), ci.add(CXs[k1]), cj.add(CYs[k1]))), () => {
					edgesOk.assign(false);
				});
			}
			If$1(nf.equal(4).and(nin.greaterThan(0)).and(nin.lessThan(4)).and(diagonal.not()).and(edgesOk).toVar(), () => {
				const poly = (side) => {
					const X = [
						0,
						1,
						2,
						3,
						4
					].map(() => float$2(0).toVar()), Y = [
						0,
						1,
						2,
						3,
						4
					].map(() => float$2(0).toVar());
					const K = [
						0,
						1,
						2,
						3,
						4
					].map(() => uint$1(0).toVar());
					const np = uint$1(0).toVar();
					const push = (x, y, k) => {
						for (let q = 0; q < 5; q++) If$1(np.equal(q), () => {
							X[q].assign(x);
							Y[q].assign(y);
							K[q].assign(k);
						});
						np.addAssign(1);
					};
					const isSide = (k) => side ? inn[k & 3] : inn[k & 3].not();
					for (let k = 0; k < 4; k++) {
						If$1(isSide(k), () => {
							push(float$2(ci.add(CXs[k])).mul(P.cell), float$2(cj.add(CYs[k])).mul(P.cell), uint$1(k));
						});
						If$1(inn[k].and(inn[k + 1 & 3].not()).or(inn[k].not().and(inn[k + 1 & 3])), () => {
							const ex = [
								0,
								1,
								0,
								0
							][k], ey = [
								0,
								0,
								1,
								0
							][k];
							const v = sil.element(idx(ci.add(ex), cj.add(ey))).toVar();
							const pv = k === 0 || k === 2 ? v.xy : v.zw;
							push(pv.x, pv.y, select$1(isSide(k), uint$1(k), uint$1(k + 1 & 3)));
						});
					}
					return {
						X,
						Y,
						K,
						np
					};
				};
				const A = poly(true), B = poly(false);
				const nA = A.np.sub(2).toVar();
				const useA = tri.lessThan(nA);
				const t = select$1(useA, tri, tri.sub(nA)).toVar();
				const id = select$1(corner.equal(0), uint$1(0), select$1(corner.equal(1), t.add(1), t.add(2))).toVar();
				const sel = (arr) => {
					let r = arr[4];
					for (let q = 3; q >= 0; q--) r = select$1(id.equal(q), arr[q], r);
					return r;
				};
				const k = select$1(useA, sel(A.K), sel(B.K)).toVar();
				zc.assign(select$1(k.equal(0), zq[0], select$1(k.equal(1), zq[1], select$1(k.equal(2), zq[2], zq[3]))));
				nn.assign(nrm.element(idx(ci.add(cX(k)), cj.add(cY(k)))).xyz);
				px.assign(select$1(useA, sel(A.X), sel(B.X)));
				py.assign(select$1(useA, sel(A.Y), sel(B.Y)));
			}).ElseIf(nf.equal(4), () => {
				If$1(tri.lessThan(2), () => {
					const t1 = tri.equal(1);
					const ox = [
						select$1(t1, int$1(1), int$1(0)),
						int$1(1),
						int$1(0)
					];
					const oy = [
						int$1(0),
						select$1(t1, int$1(1), int$1(0)),
						int$1(1)
					];
					const zs = [
						0,
						1,
						2
					].map((m) => zAt(ci.add(ox[m]), cj.add(oy[m])).toVar());
					const pick = (arr, k) => select$1(k.equal(0), arr[0], select$1(k.equal(1), arr[1], arr[2]));
					const oxc = pick(ox, corner).toVar(), oyc = pick(oy, corner).toVar();
					const a = ci.add(oxc).toVar(), b = cj.add(oyc).toVar();
					zc.assign(pick(zs, corner));
					nn.assign(nrm.element(idx(a, b)).xyz);
					If$1(cont(ci.add(ox[0]), cj.add(oy[0]), ci.add(ox[1]), cj.add(oy[1])).and(cont(ci.add(ox[1]), cj.add(oy[1]), ci.add(ox[2]), cj.add(oy[2]))).and(cont(ci.add(ox[2]), cj.add(oy[2]), ci.add(ox[0]), cj.add(oy[0]))).not(), () => {
						const far = uint$1(0).toVar();
						If$1(zs[1].greaterThan(pick(zs, far)), () => {
							far.assign(1);
						});
						If$1(zs[2].greaterThan(pick(zs, far)), () => {
							far.assign(2);
						});
						const fx = ci.add(pick(ox, far)).toVar(), fy = cj.add(pick(oy, far)).toVar();
						If$1(corner.notEqual(far).and(cont(a, b, fx, fy).not()), () => {
							zc.assign(pick(zs, far));
							nn.assign(nrm.element(idx(fx, fy)).xyz);
						});
					});
					px.assign(float$2(a).mul(P.cell));
					py.assign(float$2(b).mul(P.cell));
				});
			}).ElseIf(nf.greaterThan(0).and(U.sil.notEqual(0)), () => {
				const far = uint$1(0).toVar();
				const broken = T.bool(false).toVar();
				const zqAt = (k) => select$1(k.equal(0), zq[0], select$1(k.equal(1), zq[1], select$1(k.equal(2), zq[2], zq[3])));
				for (let k = 0; k < 4; k++) {
					If$1(zq[k].greaterThan(zqAt(far)), () => {
						far.assign(k);
					});
					for (let m = k + 1; m < 4; m++) If$1(zq[k].greaterThan(0).and(zq[m].greaterThan(0)).and(cont(ci.add(CXs[k]), cj.add(CYs[k]), ci.add(CXs[m]), cj.add(CYs[m])).not()), () => {
						broken.assign(true);
					});
				}
				const ptsX = [
					0,
					1,
					2,
					3,
					4,
					5
				].map(() => float$2(0).toVar()), ptsY = [
					0,
					1,
					2,
					3,
					4,
					5
				].map(() => float$2(0).toVar());
				const src = [
					0,
					1,
					2,
					3,
					4,
					5
				].map(() => uint$1(0).toVar());
				const np = uint$1(0).toVar();
				const push = (x, y, s) => {
					for (let q = 0; q < 6; q++) If$1(np.equal(q), () => {
						ptsX[q].assign(x);
						ptsY[q].assign(y);
						src[q].assign(s);
					});
					np.addAssign(1);
				};
				const filled = (k) => zq[k & 3].greaterThan(0);
				for (let k = 0; k < 4; k++) {
					If$1(filled(k), () => {
						push(float$2(ci.add(CXs[k])).mul(P.cell), float$2(cj.add(CYs[k])).mul(P.cell), uint$1(k));
					});
					If$1(filled(k).notEqual(filled(k + 1)), () => {
						const ex = [
							0,
							1,
							0,
							0
						][k], ey = [
							0,
							0,
							1,
							0
						][k];
						const v = sil.element(idx(ci.add(ex), cj.add(ey))).toVar();
						const pv = k === 0 || k === 2 ? v.xy : v.zw;
						push(pv.x, pv.y, select$1(filled(k), uint$1(k), uint$1(k + 1 & 3)));
					});
				}
				If$1(tri.add(2).lessThan(np), () => {
					const id = select$1(corner.equal(0), uint$1(0), select$1(corner.equal(1), tri.add(1), tri.add(2))).toVar();
					const sel = (arr) => {
						let r = arr[5];
						for (let q = 4; q >= 0; q--) r = select$1(id.equal(q), arr[q], r);
						return r;
					};
					const k = sel(src).toVar();
					If$1(broken.and(k.notEqual(far)).and(cont(ci.add(cX(k)), cj.add(cY(k)), ci.add(cX(far)), cj.add(cY(far))).not()), () => {
						k.assign(far);
					});
					zc.assign(zqAt(k));
					nn.assign(nrm.element(idx(ci.add(cX(k)), cj.add(cY(k)))).xyz);
					px.assign(sel(ptsX));
					py.assign(sel(ptsY));
				});
			});
			If$1(zc.lessThanEqual(0), () => {
				oPos.element(vi0).assign(vec4$2(0));
				oNrm.element(vi0).assign(vec4$2(0, 0, 1, 0));
			}).Else(() => {
				const clip = U.proj.mul(vec4$2(pixPos(px, py, zc), 1)).toVar();
				const ndc = clip.xy.div(clip.w).toVar();
				const pv = vec3$2(ndc.x.mul(zc).div(P.focalX), ndc.y.mul(zc).div(P.focalY), zc.negate());
				oPos.element(vi0).assign(vec4$2(U.invView.mul(vec4$2(pv, 1)).xyz, 1));
				const qx = ndc.x.mul(.5).add(.5).mul(P.sizeX), qy = float$2(.5).sub(ndc.y.mul(.5)).mul(P.sizeY);
				const st = max$1(int$1(1), int$1(P.cell.div(3))).toVar();
				const dims = ivec2$1(int$1(P.sizeX).sub(1), int$1(P.sizeY).sub(1));
				const base = ivec2$1(int$1(qx), int$1(qy)).toVar();
				const s = float$2(0).toVar();
				Loop$1({
					start: int$1(-3),
					end: int$1(3),
					condition: "<=",
					type: "int",
					name: "y"
				}, ({ y }) => {
					Loop$1({
						start: int$1(-3),
						end: int$1(3),
						condition: "<=",
						type: "int",
						name: "x"
					}, ({ x }) => {
						s.addAssign(textureLoad$1(thick, clamp$1(base.add(ivec2$1(x, y).mul(st)), ivec2$1(0, 0), dims), int$1(0)).r);
					});
				});
				oNrm.element(vi0).assign(vec4$2(normalize$2(nn), s.div(49)));
			});
		});
	})().compute(out.capacity, [64]);
}
// src/ssm.ts
/** Screen-space meshes (see shaders/ssm.ts): node grid over the sphere depth, smoothed, meshed. */
var ScreenSpaceMesh = class {
	device;
	camBuf;
	renderer;
	/** grid spacing in pixels at 720p (scaled with the height) */
	cellPx720 = 4;
	/** binomial smoothing iterations (X + Y each) */
	iterations = 3;
	/** depth jump that separates surfaces, in render radii */
	jumpRel = 4;
	/** silhouette nodes on the outer outline (false: cells with empty corners are skipped) */
	silhouette = true;
	/** outline smoothing iterations (rounded up to even) and the weight of each */
	silIterations = 4;
	silWeight = .5;
	/** TSL path: split cells at depth jumps (waterlines, overlapping water) at exact crossings */
	innerSilhouettes = true;
	gw = 0;
	gh = 0;
	uX;
	uY;
	pInit;
	pSmooth;
	pNormals;
	pSilInit;
	pSilSmooth;
	silA;
	silB;
	zA;
	zB;
	n;
	bg;
	cell = 4;
	/** TSL mode: node buffers are three.js attributes and the node passes are TSL compute (tslSsm.ts) */
	tsl;
	attrs = {};
	/** device and camBuf: the WGSL reference passes (omit for TSL only: no three.js internals) */
	constructor(device, camBuf, renderer) {
		this.device = device;
		this.camBuf = camBuf;
		this.renderer = renderer;
		if (!device) return;
		const d = device;
		const mk = () => d.createBuffer({
			size: 32,
			usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
		});
		this.uX = mk();
		this.uY = mk();
		const cm = d.createShaderModule({
			label: "ssmCompute",
			code: SSM_COMPUTE_WGSL
		});
		const comp = (entryPoint) => d.createComputePipeline({
			label: "ssm." + entryPoint,
			layout: "auto",
			compute: {
				module: cm,
				entryPoint
			}
		});
		this.pInit = comp("init");
		this.pSmooth = comp("smoothNodes");
		this.pNormals = comp("normals");
		this.pSilInit = comp("silInit");
		this.pSilSmooth = comp("silSmooth");
	}
	/** (re)allocate the node grid for a w×h target reading the sphere depth `raw` */
	resize(w, h, raw, rawTex) {
		const d = this.device;
		this.cell = Math.max(2, Math.round(this.cellPx720 * h / 720));
		this.gw = Math.ceil(w / this.cell) + 1;
		this.gh = Math.ceil(h / this.cell) + 1;
		for (const b of [
			this.zA,
			this.zB,
			this.n,
			this.silA,
			this.silB
		]) b?.destroy();
		const nodes = this.gw * this.gh;
		const backend = this.renderer?.backend;
		const st = (size, name) => {
			if (!rawTex) return d.createBuffer({
				size,
				usage: GPUBufferUsage.STORAGE
			});
			const a = new StorageBufferAttribute(new Float32Array(size / 4), size / 4 / nodes);
			this.attrs[name] = a;
			if (!d || !backend) return void 0;
			backend.createStorageAttribute(a);
			return backend.get(a).buffer;
		};
		this.zA = st(nodes * 4, "zA");
		this.zB = st(nodes * 4, "zB");
		this.n = st(nodes * 16, "n");
		this.silA = st(nodes * 16, "silA");
		this.silB = st(nodes * 16, "silB");
		if (rawTex) this.tsl = new TslSsm(this.attrs, rawTex, this.gw, this.gh);
		if (!d || !raw) return;
		const cam = {
			binding: 0,
			resource: { buffer: this.camBuf }
		};
		const bg = (p, entries) => d.createBindGroup({
			layout: p.getBindGroupLayout(0),
			entries
		});
		const u = (b) => ({
			binding: 1,
			resource: { buffer: b }
		});
		const buf = (binding, b) => ({
			binding,
			resource: { buffer: b }
		});
		this.bg = {
			init: bg(this.pInit, [
				u(this.uX),
				{
					binding: 2,
					resource: raw.createView()
				},
				buf(4, this.zA)
			]),
			x: bg(this.pSmooth, [
				u(this.uX),
				buf(3, this.zA),
				buf(4, this.zB)
			]),
			y: bg(this.pSmooth, [
				u(this.uY),
				buf(3, this.zB),
				buf(4, this.zA)
			]),
			normals: bg(this.pNormals, [
				cam,
				u(this.uX),
				buf(3, this.zA),
				buf(5, this.n)
			]),
			silInit: bg(this.pSilInit, [
				u(this.uX),
				{
					binding: 2,
					resource: raw.createView()
				},
				buf(3, this.zA),
				buf(6, this.silA)
			]),
			silAB: bg(this.pSilSmooth, [
				u(this.uX),
				buf(3, this.zA),
				buf(7, this.silA),
				buf(6, this.silB)
			]),
			silBA: bg(this.pSilSmooth, [
				u(this.uX),
				buf(3, this.zA),
				buf(7, this.silB),
				buf(6, this.silA)
			])
		};
	}
	writeParams(radius, size, focal) {
		if (this.tsl) {
			const t = this.tsl;
			t.gw.value = this.gw;
			t.gh.value = this.gh;
			t.cell.value = this.cell;
			t.jump.value = this.jumpRel * radius;
			t.silW.value = this.silWeight;
			t.inner.value = this.innerSilhouettes ? 1 : 0;
			if (size) {
				t.sizeX.value = size[0];
				t.sizeY.value = size[1];
			}
			if (focal) {
				t.focalX.value = focal[0];
				t.focalY.value = focal[1];
			}
		}
		const mk = (dx, dy) => {
			const b = /* @__PURE__ */ new ArrayBuffer(32), u = new Uint32Array(b), f = new Float32Array(b), i = new Int32Array(b);
			u[0] = this.gw;
			u[1] = this.gh;
			f[2] = this.cell;
			f[3] = this.jumpRel * radius;
			i[4] = dx;
			i[5] = dy;
			f[6] = this.silhouette ? 1 : 0;
			f[7] = this.silWeight;
			return b;
		};
		if (!this.device) return;
		this.device.queue.writeBuffer(this.uX, 0, mk(1, 0));
		this.device.queue.writeBuffer(this.uY, 0, mk(0, 1));
	}
	encodeNodes(enc, timestampWrites) {
		const bg = this.bg;
		const gx = Math.ceil(this.gw / 8), gy = Math.ceil(this.gh / 8);
		const p = enc.beginComputePass(timestampWrites ? { timestampWrites } : {});
		p.setPipeline(this.pInit);
		p.setBindGroup(0, bg.init);
		p.dispatchWorkgroups(gx, gy);
		p.setPipeline(this.pSmooth);
		for (let k = 0; k < this.iterations; k++) {
			p.setBindGroup(0, bg.x);
			p.dispatchWorkgroups(gx, gy);
			p.setBindGroup(0, bg.y);
			p.dispatchWorkgroups(gx, gy);
		}
		p.setPipeline(this.pNormals);
		p.setBindGroup(0, bg.normals);
		p.dispatchWorkgroups(gx, gy);
		if (this.silhouette) {
			p.setPipeline(this.pSilInit);
			p.setBindGroup(0, bg.silInit);
			p.dispatchWorkgroups(gx, gy);
			p.setPipeline(this.pSilSmooth);
			for (let k = 0; k < Math.ceil(this.silIterations / 2); k++) {
				p.setBindGroup(0, bg.silAB);
				p.dispatchWorkgroups(gx, gy);
				p.setBindGroup(0, bg.silBA);
				p.dispatchWorkgroups(gx, gy);
			}
		}
		p.end();
	}
	/** the TSL node passes in WGSL order (renderer.compute(...) them) */
	tslNodes() {
		const k = this.tsl.kernels;
		const out = [k.init];
		for (let i = 0; i < this.iterations; i++) out.push(k.smoothX, k.smoothY);
		out.push(k.normals);
		if (this.silhouette) {
			out.push(k.silInit);
			for (let i = 0; i < Math.ceil(this.silIterations / 2); i++) out.push(k.silAB, k.silBA);
		}
		return out;
	}
};
// src/water.ts
var { uniform: uniform$1, vec2: vec2$1, vec3: vec3$1, vec4: vec4$1, float: float$1, max, min: min$1, pow, dot: dot$2, exp, mix, normalize: normalize$1, reflect, smoothstep, varying, cos, screenUV, screenSize, viewportSharedTexture, positionWorld, cameraPosition, cameraViewMatrix, cameraWorldMatrix, positionViewDirection, sRGBTransferEOTF, sRGBTransferOETF } = TSL;
/** the app's analytic sky (display values): horizon to zenith, ground below, and a sun */
function appSky(d, sun) {
	const up = max(d.y, 0);
	const sky = mix(vec3$1(.8, .86, .92), vec3$1(.22, .42, .78), pow(up, .6));
	const c = mix(vec3$1(.32, .3, .27), sky, smoothstep(-.03, .03, d.y));
	const s = max(dot$2(d, sun), 0);
	return c.add(vec3$1(1, .95, .85).mul(pow(s, 900).mul(8).add(pow(s, 12).mul(.18))));
}
/**
* Screen-space water after the app. Tune it with the uniforms; replace the sky with `sky`
* (a function of the world reflection direction returning a display-space colour).
*/
var FluidWaterMaterial = class extends MeshBasicNodeMaterial {
	isFluidWaterMaterial = true;
	/** absorption per metre of thickness (r, g, b); the app's (4.5, 1.6, 0.9) × 2.5 */
	absorption = uniform$1(new Vector3(11.25, 4, 2.25));
	/** in-scattered colour where the water is thick (display values) */
	scatter = uniform$1(new Vector3(.03, .16, .24));
	/** refraction offset in screen heights per metre of thickness (app 0.06) */
	refraction = uniform$1(.06);
	/** sun direction in world space (towards the sun), for the highlight and the default sky */
	sun = uniform$1(new Vector3(.4, .8, .35).normalize());
	/**
	* calm surfaces (degrees): where the surface normal is within this angle of straight up, it is
	* eased towards up, so the small ripples of settled water stop bending the floor and the
	* highlights; steeper waves are untouched. 0 turns it off.
	*/
	calm = uniform$1(10);
	/** reflected environment: (direction in world) => display-space colour; default: the app's sky */
	sky;
	constructor() {
		super({
			transparent: true,
			depthWrite: false
		});
		this.blending = NormalBlending;
		this.toneMapped = false;
	}
	/** builds the colour from the surface's per-vertex inputs (FluidSurface calls this) */
	setInputs(inputs) {
		const n0 = normalize$1(varying(inputs.normalView, "vWaterN"));
		const upV = normalize$1(cameraViewMatrix.mul(vec4$1(0, 1, 0, 0)).xyz);
		const cosT = dot$2(n0, upV);
		const c0 = cos(this.calm.mul(Math.PI / 180)), c1 = cos(this.calm.mul(Math.PI / 360));
		const n = normalize$1(mix(n0, upV, this.calm.greaterThan(0).select(smoothstep(c0, c1, cosT), float$1(0))));
		const th = varying(inputs.thickness, "vWaterT");
		const V = positionViewDirection;
		const ndv = max(dot$2(n, V), 0);
		const F = float$1(.02).add(float$1(.98).mul(pow(float$1(1).sub(ndv), 5)));
		const nW = cameraWorldMatrix.mul(vec4$1(n, 0)).xyz;
		const vW = normalize$1(positionWorld.sub(cameraPosition));
		const refl = (this.sky ?? appSky)(reflect(vW, nW), this.sun);
		const off = vec2$1(n.x.mul(screenSize.y.div(screenSize.x)), n.y.negate()).mul(this.refraction).mul(min$1(th, 1));
		const refr = sRGBTransferOETF(viewportSharedTexture(screenUV.add(off)).rgb);
		const Tr = exp(this.absorption.negate().mul(th));
		const water = refr.mul(Tr).add(this.scatter.mul(float$1(1).sub(Tr)));
		const spec = pow(max(dot$2(n, normalize$1(normalize$1(cameraViewMatrix.mul(vec4$1(this.sun, 0)).xyz).add(V))), 0), 400).mul(3);
		const col = mix(water, refl, F).add(spec);
		this.colorNode = sRGBTransferEOTF(col.max(0));
		this.opacityNode = float$1(1);
		this.needsUpdate = true;
	}
};
// src/surface.ts
var BAKE_WGSL = SSM_MESH_WGSL.replace("@vertex fn vsMesh(@builtin(vertex_index) vi: u32) -> MV", "fn vsMesh(vi: u32) -> MV").replace(/struct MO[\s\S]*$/, "") + `
@group(0) @binding(5) var<storage, read_write> outPos: array<vec4f>;
@group(0) @binding(6) var<storage, read_write> outNrm: array<vec4f>;
@group(0) @binding(7) var<uniform> nVerts: vec4u;
@group(0) @binding(8) var thick: texture_2d<f32>;
// water thickness along the view ray at a pixel: the app's thickness pass (sphere chords, summed),
// averaged over 7×7 taps a third of a node cell apart, in place of the app's half-resolution blur
fn thicknessAt(px: vec2f) -> f32 {
  let dims = vec2i(textureDimensions(thick)) - vec2i(1);
  let st = max(1, i32(ssm.cell / 3.0));
  var s = 0.0;
  for (var y = -3; y <= 3; y++) { for (var x = -3; x <= 3; x++) {
    s += textureLoad(thick, clamp(vec2i(px) + st * vec2i(x, y), vec2i(0), dims), 0).r;
  } }
  return s / 49.0;
}
@compute @workgroup_size(64)
fn bake(@builtin(global_invocation_id) g: vec3u) {
  let vi = g.x + g.y * 65535u * 64u;
  if (vi >= nVerts.x) { return; }
  // the grid's y runs down the screen, so its triangles wind clockwise: swap two corners so they
  // face the camera under three.js's default back-face culling
  let corner = vi % 3u;
  let v = vsMesh(vi - corner + select(select(1u, 2u, corner == 1u), 0u, corner == 0u));
  if (v.vz <= 0.0) { outPos[vi] = vec4f(0.0); outNrm[vi] = vec4f(0.0, 0.0, 1.0, 0.0); return; }
  let ndc = v.pos.xy / v.pos.w;
  let pv = vec3f(ndc.x * v.vz / cam.focal.x, ndc.y * v.vz / cam.focal.y, -v.vz);
  outPos[vi] = vec4f((cam.invView * vec4f(pv, 1.0)).xyz, 1.0);
  let px = vec2f((ndc.x * 0.5 + 0.5) * cam.size.x, (0.5 - ndc.y * 0.5) * cam.size.y);
  outNrm[vi] = vec4f(normalize(v.n), thicknessAt(px));
}`;
/**
* The screen-space mesh (Müller et al. 2007; app `surf=3`) as a three.js mesh. Before three.js
* draws it (onBeforeRender), it renders the particles' sphere depth into its own target, runs the
* node passes of web/src/ssm.ts and bakes the mesh vertices. The mesh is then an ordinary
* transparent three.js mesh: depth-tested against the scene, lit and refracting with three.js's
* own physical material. Add it to the same parent as the tank (it is in tank space).
*/
var FluidSurface = class extends Mesh {
	renderer;
	fluid;
	ssm;
	radiusRel;
	/** multiplies the measured water thickness (the absorption) */
	thicknessScale = uniform$5(1);
	/** the current per-vertex inputs (recreated when the mesh grows: use look() to stay in step) */
	inputs;
	lookFn;
	/** optional GPU timing (benchmarks): 'surface.depth', 'surface.nodes', 'surface.bake' */
	profiler;
	device;
	/** whether the WGSL reference passes exist (passes 'wgsl' or 'both') */
	wgsl;
	camBuf;
	camData = /* @__PURE__ */ new Float32Array(92);
	pDepth;
	bgDepth;
	bgThick;
	pBake;
	pThick;
	thick;
	nBuf;
	raw;
	zbuf;
	w = 0;
	h = 0;
	verts = 0;
	capacity = 0;
	posAttr;
	nrmAttr;
	bgBake;
	size = new Vector2();
	/** the particles' front-most linear eye depth per pixel (0 = no water), for FluidFoam; updated each frame */
	depthTexture = new DataTexture(/* @__PURE__ */ new Float32Array(4), 1, 1, RedFormat, FloatType);
	m = new Matrix4();
	clearTmp = new Color();
	tslBake;
	uProj = uniform$5(new Matrix4());
	uInvView = uniform$5(new Matrix4());
	uSil = uniform$5(1);
	uNVerts = uniform$5(0, "uint");
	/** whether the node passes run in TSL (see FluidSurfaceOptions.passes); switchable at run time */
	tslPasses;
	rawRT;
	thickRT;
	/** TSL raster passes (sphere depth, thickness) as three.js scenes; see tslRaster.ts */
	sprites;
	/** run the particle depth/thickness passes as three.js scenes (else the WGSL pipelines) */
	tslRaster;
	constructor(renderer, fluid, o = {}) {
		const ab = o.absorption ?? [
			11.25,
			4,
			2.25
		];
		let mat = o.material;
		if (!mat && o.water !== "physical") {
			const w = new FluidWaterMaterial();
			w.absorption.value.set(ab[0], ab[1], ab[2]);
			mat = w;
		}
		mat ??= new MeshPhysicalNodeMaterial({
			color: new Color(o.color ?? 0xffffff),
			roughness: .04,
			metalness: 0,
			ior: 1.33,
			transmission: 1,
			thickness: .3,
			attenuationDistance: 1,
			attenuationColor: new Color().setRGB(Math.exp(-ab[0]), Math.exp(-ab[1]), Math.exp(-ab[2])),
			specularIntensity: 1,
			transparent: true,
			depthWrite: false
		});
		super(new BufferGeometry(), mat);
		this.renderer = renderer;
		this.fluid = fluid;
		this.radiusRel = o.radiusRel ?? .6;
		this.lookFn = o.look;
		this.frustumCulled = false;
		const passes = fluid.tsl ? o.passes ?? "tsl" : "wgsl";
		this.wgsl = passes !== "tsl";
		if (this.wgsl && !fluid.wgsl) throw new Error("FluidSurface passes 'wgsl' / 'both' need FluidSimulation.create({ wgslPasses: true })");
		this.tslPasses = this.tslRaster = passes !== "wgsl";
		if (fluid.tsl) this.sprites = new SpriteScenes(fluid.tsl.buffers.attrs.pos, fluid.count);
		if (!this.wgsl) {
			this.ssm = new ScreenSpaceMesh(void 0, void 0, renderer);
			if (o.cellPx720) this.ssm.cellPx720 = o.cellPx720;
			this.initVertices();
			return;
		}
		const d = this.device = fluid.device;
		this.camBuf = d.createBuffer({
			label: "fluidCam",
			size: 368,
			usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
		});
		this.nBuf = d.createBuffer({
			size: 16,
			usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
		});
		this.ssm = new ScreenSpaceMesh(d, this.camBuf, renderer);
		if (o.cellPx720) this.ssm.cellPx720 = o.cellPx720;
		const part = d.createShaderModule({
			label: "fluidParticles",
			code: PARTICLE_WGSL
		});
		this.pDepth = d.createRenderPipeline({
			label: "fluid.sphereDepth",
			layout: "auto",
			vertex: {
				module: part,
				entryPoint: "vsParticle"
			},
			fragment: {
				module: part,
				entryPoint: "fsDepth",
				targets: [{ format: "r32float" }]
			},
			depthStencil: {
				format: "depth32float",
				depthWriteEnabled: true,
				depthCompare: "less"
			}
		});
		this.pThick = d.createRenderPipeline({
			label: "fluid.thickness",
			layout: "auto",
			vertex: {
				module: part,
				entryPoint: "vsParticle"
			},
			fragment: {
				module: part,
				entryPoint: "fsThickness",
				targets: [{
					format: "r16float",
					blend: {
						color: {
							srcFactor: "one",
							dstFactor: "one"
						},
						alpha: {
							srcFactor: "one",
							dstFactor: "one"
						}
					}
				}]
			}
		});
		this.bgThick = d.createBindGroup({
			layout: this.pThick.getBindGroupLayout(0),
			entries: [{
				binding: 0,
				resource: { buffer: this.camBuf }
			}, {
				binding: 1,
				resource: { buffer: fluid.sim.buffers.pos }
			}]
		});
		this.bgDepth = d.createBindGroup({
			layout: this.pDepth.getBindGroupLayout(0),
			entries: [{
				binding: 0,
				resource: { buffer: this.camBuf }
			}, {
				binding: 1,
				resource: { buffer: fluid.sim.buffers.pos }
			}]
		});
		this.pBake = d.createComputePipeline({
			label: "fluid.bake",
			layout: "auto",
			compute: {
				module: d.createShaderModule({
					label: "fluidBake",
					code: BAKE_WGSL
				}),
				entryPoint: "bake"
			}
		});
		this.initVertices();
	}
	initVertices() {
		this.renderer.getDrawingBufferSize(this.size);
		const cell = Math.max(2, Math.round(this.ssm.cellPx720 * this.size.y / 720));
		this.allocVertices(Math.ceil((this.size.x / cell + 2) * (this.size.y / cell + 2) * 12 * 1.5));
	}
	resize(w, h) {
		const d = this.device;
		const be = this.renderer.backend;
		this.w = w;
		this.h = h;
		this.zbuf?.destroy();
		this.thickRT?.dispose();
		this.thickRT = new RenderTarget(w, h, {
			type: HalfFloatType,
			format: RedFormat,
			depthBuffer: false,
			magFilter: NearestFilter,
			minFilter: NearestFilter,
			generateMipmaps: false
		});
		this.renderer.initRenderTarget(this.thickRT);
		if (this.wgsl) this.thick = be.get(this.thickRT.texture).texture;
		this.rawRT?.dispose();
		this.rawRT = new RenderTarget(w, h, {
			type: FloatType,
			format: RedFormat,
			depthBuffer: true,
			depthTexture: new DepthTexture(w, h, FloatType),
			magFilter: NearestFilter,
			minFilter: NearestFilter,
			generateMipmaps: false
		});
		this.renderer.initRenderTarget(this.rawRT);
		if (this.wgsl) {
			this.raw = be.get(this.rawRT.texture).texture;
			this.zbuf = d.createTexture({
				size: [w, h],
				format: "depth32float",
				usage: GPUTextureUsage.RENDER_ATTACHMENT
			});
		}
		this.ssm.resize(w, h, this.raw, this.rawRT.texture);
		this.depthTexture = this.rawRT.texture;
		this.onResize?.();
		this.verts = (this.ssm.gw - 1) * (this.ssm.gh - 1) * 12;
		if (this.verts > this.capacity) this.allocVertices(Math.ceil(this.verts * 1.25));
		this.geometry.setDrawRange(0, this.verts);
		this.bgBake = void 0;
		this.tslBake = void 0;
	}
	allocVertices(n) {
		this.capacity = n;
		this.tslBake = void 0;
		this.posAttr = new StorageBufferAttribute(n, 4);
		this.nrmAttr = new StorageBufferAttribute(n, 4);
		if (this.wgsl) {
			const backend = this.renderer.backend;
			backend.createStorageAttribute(this.posAttr);
			backend.createStorageAttribute(this.nrmAttr);
		}
		const geo = new BufferGeometry();
		geo.setAttribute("position", this.posAttr);
		this.geometry.dispose();
		this.geometry = geo;
		const pos = storage$4(this.posAttr, "vec4", n).toReadOnly().element(vertexIndex);
		const nrm = storage$4(this.nrmAttr, "vec4", n).toReadOnly().element(vertexIndex);
		const raw = float$5(nrm.w);
		this.inputs = {
			thickness: raw.mul(this.thicknessScale),
			thicknessRaw: raw,
			normalView: vec3$5(nrm.x, nrm.y, nrm.z),
			positionTank: vec3$5(pos.x, pos.y, pos.z)
		};
		this.applyNodes();
	}
	applyNodes() {
		const m = this.material;
		m.positionNode = this.inputs.positionTank;
		m.normalNode = this.inputs.normalView;
		if ("thicknessNode" in m || m.isMeshPhysicalNodeMaterial) m.thicknessNode = this.inputs.thickness;
		if (m.isFluidWaterMaterial) m.setInputs(this.inputs);
		this.lookFn?.(this.inputs, m);
		m.needsUpdate = true;
	}
	/**
	* Customises the water with TSL: fn(inputs, material) sets material nodes from the surface's
	* per-vertex inputs. It runs now and again whenever the mesh is reallocated. Pass undefined to
	* stop; nodes fn already set stay until you clear them.
	*/
	look(fn) {
		this.lookFn = fn;
		this.applyNodes();
		return this;
	}
	/**
	* Replaces the water's material with any NodeMaterial (an opaque MeshStandardNodeMaterial for
	* slime, a MeshBasicNodeMaterial for a flat look, ...). The surface keeps driving its position,
	* normal and (for physical materials) thickness nodes. A look belongs to its material: the
	* new one gets the look passed here (or none), not the previous material's.
	*/
	setMaterial(m, look) {
		this.material = m;
		this.lookFn = look;
		this.applyNodes();
		return this;
	}
	/**
	* Colour by depth: water `metres` thick gets the full colour (the app's deep-tank blue at 0.4 m).
	* Sets the absorption to hue / metres per metre; hue defaults to the app's (4.5, 1.6, 0.9). Use
	* it for shallow water: 16 cm over pale stone wants setColorDepth(0.16) or so.
	*/
	setColorDepth(metres, hue = [
		4.5,
		1.6,
		.9
	]) {
		const k = 1 / Math.max(metres, .001);
		return this.setAbsorption(hue[0] * k, hue[1] * k, hue[2] * k);
	}
	/** absorption per metre of thickness (r, g, b): transmittance exp(-absorption × thickness), on the default water (either kind) */
	setAbsorption(r, g, b) {
		if (this.material.isFluidWaterMaterial) {
			this.material.absorption.value.set(r, g, b);
			return this;
		}
		const m = this.material;
		m.attenuationColor?.setRGB(Math.exp(-r), Math.exp(-g), Math.exp(-b));
		if (m.attenuationDistance !== void 0) m.attenuationDistance = 1;
		return this;
	}
	gpuBuffer(a) {
		return this.renderer.backend.get(a).buffer;
	}
	/** called after the targets were reallocated (FluidFoam rebinds the depth texture) */
	onResize;
	/**
	* Cameras that run the screen-space passes. null (default): every camera except CubeCamera faces
	* (reflection / light probes). Other cameras draw the last mesh as it is: it lives in tank space,
	* so it still looks right from nearby views, just a frame old and shaped for the main view.
	* Set e.g. `surface.cameras = [camera]` when you render the scene from other cameras too.
	*/
	cameras = null;
	/** whether this camera runs the passes (see `cameras`) */
	runsPasses(camera) {
		if (this.cameras) return this.cameras.includes(camera);
		return camera.parent?.type !== "CubeCamera";
	}
	onBeforeRender = (_r, _s, camera) => {
		if (this.runsPasses(camera)) this.update(camera);
	};
	/** Runs the per-camera passes. Called by three.js before drawing the mesh. */
	update(camera) {
		this.renderer.getDrawingBufferSize(this.size);
		const w = Math.max(1, Math.floor(this.size.x)), h = Math.max(1, Math.floor(this.size.y));
		if (w !== this.w || h !== this.h) this.resize(w, h);
		const parent = this.parent;
		this.m.multiplyMatrices(camera.matrixWorldInverse, parent ? parent.matrixWorld : new Matrix4());
		const view = this.m.elements;
		const proj = camera.projectionMatrix.clone();
		if (camera.coordinateSystem !== 2001) {
			const e = proj.elements;
			for (const c of [
				0,
				1,
				2,
				3
			]) e[c * 4 + 2] = .5 * e[c * 4 + 2] + .5 * e[c * 4 + 3];
		}
		const inv = this.m.clone().invert();
		const radius = this.radiusRel * this.fluid.spacing;
		this.ssm.writeParams(radius, [w, h], [proj.elements[0], proj.elements[5]]);
		const d = this.device;
		let enc;
		if (this.wgsl) {
			const f = this.camData;
			f.set(view, 0);
			f.set(proj.elements, 16);
			f.set(inv.elements, 32);
			f.set([
				inv.elements[12],
				inv.elements[13],
				inv.elements[14]
			], 48);
			f[51] = radius;
			f[59] = 1;
			f.set([w, h], 64);
			f.set([proj.elements[0], proj.elements[5]], 66);
			f[79] = .3;
			d.queue.writeBuffer(this.camBuf, 0, f);
			d.queue.writeBuffer(this.nBuf, 0, new Uint32Array([
				this.verts,
				0,
				0,
				0
			]));
			if (!this.bgBake) {
				const b = (binding, buffer) => ({
					binding,
					resource: { buffer }
				});
				const s = this.ssm;
				this.bgBake = d.createBindGroup({
					layout: this.pBake.getBindGroupLayout(0),
					entries: [
						b(0, this.camBuf),
						b(1, s.uX),
						b(2, s.zA),
						b(3, s.n),
						b(4, s.silA),
						b(5, this.gpuBuffer(this.posAttr)),
						b(6, this.gpuBuffer(this.nrmAttr)),
						b(7, this.nBuf),
						{
							binding: 8,
							resource: this.thick.createView()
						}
					]
				});
			}
		}
		const pr = this.profiler;
		if (this.tslRaster && this.sprites) {
			const sp = this.sprites;
			sp.view.value.copy(this.m);
			sp.proj.value.copy(proj);
			sp.radius.value = radius;
			const r = this.renderer, prevRT = r.getRenderTarget(), prevAuto = r.autoClear, prevAlpha = r.getClearAlpha();
			r.getClearColor(this.clearTmp);
			r.setClearColor(0, 0);
			r.autoClear = true;
			r.setRenderTarget(this.rawRT);
			r.render(sp.depthScene, passCamera);
			r.setRenderTarget(this.thickRT);
			r.render(sp.thickScene, passCamera);
			r.setRenderTarget(prevRT);
			r.autoClear = prevAuto;
			r.setClearColor(this.clearTmp, prevAlpha);
		} else {
			enc = d.createCommandEncoder({ label: "fluid.surface" });
			const t0 = pr?.slot("surface.depth");
			const p = enc.beginRenderPass({
				...t0 ? { timestampWrites: t0 } : {},
				colorAttachments: [{
					view: this.raw.createView(),
					loadOp: "clear",
					storeOp: "store",
					clearValue: [
						0,
						0,
						0,
						0
					]
				}],
				depthStencilAttachment: {
					view: this.zbuf.createView(),
					depthLoadOp: "clear",
					depthStoreOp: "discard",
					depthClearValue: 1
				}
			});
			p.setPipeline(this.pDepth);
			p.setBindGroup(0, this.bgDepth);
			p.draw(6, this.fluid.count);
			p.end();
			const tp = enc.beginRenderPass({ colorAttachments: [{
				view: this.thick.createView(),
				loadOp: "clear",
				storeOp: "store",
				clearValue: [
					0,
					0,
					0,
					0
				]
			}] });
			tp.setPipeline(this.pThick);
			tp.setBindGroup(0, this.bgThick);
			tp.draw(6, this.fluid.count);
			tp.end();
		}
		if (this.tslPasses && this.ssm.tsl) {
			if (enc) d.queue.submit([enc.finish()]);
			if (!this.tslBake) this.tslBake = buildBake(this.ssm.tsl, this.ssm.attrs, this.ssm.gw, this.ssm.gh, {
				pos: this.posAttr,
				nrm: this.nrmAttr,
				capacity: this.capacity
			}, this.thickRT.texture, {
				proj: this.uProj,
				invView: this.uInvView,
				sil: this.uSil,
				nVerts: this.uNVerts
			});
			this.uProj.value.copy(proj);
			this.uInvView.value.copy(inv);
			this.uSil.value = this.ssm.silhouette ? 1 : 0;
			this.uNVerts.value = this.verts;
			this.renderer.compute([...this.ssm.tslNodes(), this.tslBake]);
			return;
		}
		enc ??= d.createCommandEncoder({ label: "fluid.surface.nodes" });
		this.ssm.encodeNodes(enc, pr?.slot("surface.nodes"));
		const t2 = pr?.slot("surface.bake");
		const c = enc.beginComputePass({
			label: "fluid.bake",
			...t2 ? { timestampWrites: t2 } : {}
		});
		c.setPipeline(this.pBake);
		c.setBindGroup(0, this.bgBake);
		const groups = Math.ceil(this.verts / 64);
		c.dispatchWorkgroups(Math.min(groups, 65535), Math.ceil(groups / 65535));
		c.end();
		d.queue.submit([enc.finish()]);
	}
};
// src/foam.ts
/**
* Foam (app `foam=1`): particles with a foam amount, near the free surface, drawn as soft white
* sprites. The fade terms are those of the app's vsFoam/fsFoam (shaders/render.ts). The app hides
* foam below the surface with its raw fluid depth; here the sprite is pulled 1.5 radii towards the
* camera instead and three.js's depth test does the rest. Add it next to the FluidSurface.
*/
var FluidFoam = class extends Sprite {
	/** the foam's TSL inputs; stable for the foam's lifetime */
	inputs;
	constructor(fluid, surface, radiusRel = .6) {
		const mat = new SpriteNodeMaterial({
			transparent: true,
			depthWrite: false,
			blending: AdditiveBlending
		});
		const n = fluid.count;
		const r = radiusRel * fluid.spacing;
		const q = storage$4(fluid.positions, "vec4", n).toReadOnly().element(instanceIndex$2);
		const foam = storage$4(fluid.foam, "float", n).toReadOnly().element(instanceIndex$2);
		const p = vec3$5(q.x, q.y, q.z);
		const eye = modelWorldMatrixInverse.mul(vec4$5(cameraPosition$1, 1)).xyz;
		mat.positionNode = p.add(eye.sub(p).normalize().mul(1.5 * r));
		const depthTex = texture(surface.depthTexture, screenUV$1);
		surface.onResize = () => {
			depthTex.value = surface.depthTexture;
		};
		const ez = modelViewMatrix.mul(vec4$5(p, 1)).z.negate();
		const fz = depthTex.r;
		const vis = fz.greaterThan(0).select(float$5(1).sub(smoothstep$1(r, 4 * r, ez.sub(r).sub(fz))), float$5(1));
		mat.scaleNode = float$5(r * 2.2 * 2);
		const a = smoothstep$1(.2, .7, foam).mul(float$5(1).sub(smoothstep$1(.8, .95, q.w))).mul(q.w.greaterThanEqual(.3).select(1, 0));
		const d = uv().sub(.5).mul(2);
		const r2 = d.dot(d);
		const w = float$5(1).sub(r2).max(0).pow(2);
		super(mat);
		this.inputs = {
			amount: a,
			foamRaw: foam,
			density: q.w,
			visibility: vis,
			falloff: w,
			positionTank: p
		};
		this.look();
		this.count = n;
		this.frustumCulled = false;
		this.renderOrder = 1;
	}
	/**
	* Customises the foam with TSL. The defaults (white, additive, 35 % peak opacity) are set first,
	* then fn(inputs, material) may replace any of them. look() with no argument restores the defaults.
	*/
	look(fn) {
		const m = this.material, i = this.inputs;
		m.blending = AdditiveBlending;
		m.colorNode = vec4$5(.95, .97, 1, 1);
		m.opacityNode = i.amount.mul(i.falloff).mul(i.visibility).mul(.35);
		fn?.(i, m);
		m.needsUpdate = true;
		return this;
	}
};
// src/spray.ts
/**
* Spray (the app's vsSpray/fsSpray, shaders/render.ts): isolated particles, whose density ratio is
* below `threshold`, are not part of the surface; they are drawn as small soft droplets. Sparser
* ones are fainter, so lone stragglers read as fine mist. A droplet at or behind the water's front
* is a straggler of the sheet and is hidden; the scene hides the rest by the depth test.
* Add it next to the FluidSurface (in the same frame).
*/
var FluidSpray = class extends Sprite {
	/** droplet colour (linear) */
	color;
	/** overall opacity scale (1 = the app's 0.2 … 0.6) */
	opacity;
	/** droplet size relative to the particle's render radius (app 0.45) */
	size;
	/** sun direction in world space (towards the sun), for the droplets' soft shading */
	sun;
	/** threshold: density ratio below which a particle is spray (the surface passes use 0.3) */
	constructor(fluid, surface, radiusRel = .6, threshold = .3) {
		const U = {
			color: uniform$5(new Vector3(.84, .91, 1)),
			opacity: uniform$5(1),
			size: uniform$5(.45),
			sun: uniform$5(new Vector3(.4, .8, .35).normalize())
		};
		const mat = new SpriteNodeMaterial({
			transparent: true,
			depthWrite: false,
			blending: NormalBlending
		});
		const n = fluid.count;
		const r = radiusRel * fluid.spacing;
		const q = storage$4(fluid.positions, "vec4", n).toReadOnly().element(instanceIndex$2);
		const p = vec3$5(q.x, q.y, q.z);
		const isSpray = q.w.lessThan(threshold);
		mat.positionNode = p;
		mat.scaleNode = isSpray.select(U.size.mul(2 * r), float$5(0));
		const depthTex = texture(surface.depthTexture, screenUV$1);
		const prev = surface.onResize;
		surface.onResize = () => {
			prev?.();
			depthTex.value = surface.depthTexture;
		};
		const ez = modelViewMatrix.mul(vec4$5(p, 1)).z.negate();
		const a = float$5(.2).add(clamp$4(q.w.div(threshold), 0, 1).mul(.4));
		const d = uv().sub(.5).mul(2);
		const r2 = d.dot(d);
		const L = cameraViewMatrix$1.mul(vec4$5(U.sun, 0)).xyz.normalize();
		mat.colorNode = Fn$4(() => {
			If$4(r2.greaterThan(1), () => {
				Discard$1();
			});
			const fz = depthTex.r;
			If$4(fz.greaterThan(0).and(ez.greaterThan(fz.sub(r))), () => {
				Discard$1();
			});
			const nrm = vec3$5(d.x, d.y, sqrt$2(float$5(1).sub(r2)));
			const lit = float$5(.75).add(max$4(nrm.dot(L), 0).mul(.25));
			return vec4$5(U.color.mul(lit), 1);
		})();
		mat.opacityNode = a.mul(float$5(1).sub(r2.mul(r2))).mul(U.opacity);
		super(mat);
		this.color = U.color;
		this.opacity = U.opacity;
		this.size = U.size;
		this.sun = U.sun;
		this.count = n;
		this.frustumCulled = false;
		this.renderOrder = 1;
	}
};
// src/shaders/caustics.ts
var CAU = `
struct Cau {
  L: vec3f, radius: f32,
  u: vec3f, sMax: f32,
  v: vec3f, sRange: f32,
  o: vec2f, ext: vec2f,       // light-map rectangle in (a, b)
  box: vec3f, spray: f32,
  lsize: vec2f, cell: f32, jump: f32, // light-map size in texels, node spacing in texels, depth jump (in s)
  nodes: vec2u, dir: vec2i,   // node grid size, smoothing direction
  fsize: vec2f, eta: f32, splat: f32, // floor-map size in texels, refraction ratio, splat σ in texels
}
@group(0) @binding(0) var<uniform> cau: Cau;
fn nodeIdx(i: i32, j: i32) -> u32 { return u32(j) * cau.nodes.x + u32(i); }
fn inGrid(i: i32, j: i32) -> bool { return i >= 0 && j >= 0 && i < i32(cau.nodes.x) && j < i32(cau.nodes.y); }
// (a, b) of node (i, j)
fn nodeAB(i: i32, j: i32) -> vec2f { return cau.o + vec2f(f32(i), f32(j)) * cau.cell / cau.lsize * cau.ext; }
fn world(ab: vec2f, s: f32) -> vec3f { return ab.x * cau.u + ab.y * cau.v + s * cau.L; }
// where the unrefracted light ray through (a, b) meets the floor y = 0
fn straightFloor(ab: vec2f) -> vec2f {
  let s0 = -(ab.x * cau.u.y + ab.y * cau.v.y) / cau.L.y;
  return world(ab, s0).xz;
}
const EMPTY = -1e9;
// where a ray that reaches the floor plane at f (travelling along t, t.y < 0) really lands, unfolded:
// back up to the last wall plane it crossed (the first it met)
fn fold(f: vec2f, t: vec3f) -> vec2f {
  let sx = select(0.0, f.x / t.x, f.x < 0.0 && t.x < 0.0);
  let sz = select(0.0, f.y / t.z, f.y < 0.0 && t.z < 0.0);
  let s = max(sx, sz);
  if (s <= 0.0) { return f; }
  let q = vec3f(f.x, 0.0, f.y) - s * t;
  if (sx >= sz) { return vec2f(-q.y, q.z); }
  return vec2f(q.x, -q.y);
}
fn foldStraight(f: vec2f) -> vec2f { return fold(f, -cau.L); }
`;
var CAU_DEPTH_WGSL = `${CAU}
@group(0) @binding(1) var<storage, read> particles: array<vec4f>;
struct V { @builtin(position) pos: vec4f, @location(0) uv: vec2f, @location(1) s: f32 }
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> V {
  var corners = array<vec2f, 6>(vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0),
                                vec2f(-1.0, -1.0), vec2f(1.0, 1.0), vec2f(-1.0, 1.0));
  let uv = corners[vi];
  let q = particles[ii];
  if (q.w < cau.spray) { return V(vec4f(2.0, 2.0, 2.0, 1.0), uv, 0.0); }
  let ab = vec2f(dot(q.xyz, cau.u), dot(q.xyz, cau.v)) + uv * cau.radius;
  let t = (ab - cau.o) / cau.ext;
  return V(vec4f(t.x * 2.0 - 1.0, 1.0 - t.y * 2.0, 0.5, 1.0), uv, dot(q.xyz, cau.L));
}
@fragment fn fs(in: V) -> @builtin(frag_depth) f32 {
  let d2 = dot(in.uv, in.uv);
  if (d2 > 1.0) { discard; }
  let s = in.s + cau.radius * sqrt(1.0 - d2);
  return clamp((cau.sMax - s) / cau.sRange, 0.0, 1.0);
}`;
var CAU_NODES_WGSL = `${CAU}
@group(0) @binding(1) var ldepth: texture_depth_2d;
@group(0) @binding(2) var<storage, read> zin: array<f32>;
@group(0) @binding(3) var<storage, read_write> zout: array<f32>;
@group(0) @binding(4) var<storage, read_write> hits: array<vec4f>;
fn zAt(i: i32, j: i32) -> f32 { if (!inGrid(i, j)) { return EMPTY; } return zin[nodeIdx(i, j)]; }
fn joined(a: f32, b: f32) -> bool { return a > EMPTY && b > EMPTY && abs(a - b) < cau.jump; }

// highest surface (smallest depth) in the node's footprint
@compute @workgroup_size(8, 8)
fn init(@builtin(global_invocation_id) g: vec3u) {
  if (g.x >= cau.nodes.x || g.y >= cau.nodes.y) { return; }
  let c = vec2i(vec2f(g.xy) * cau.cell);
  let r = i32(ceil(cau.cell * 0.5));
  let dims = vec2i(cau.lsize) - vec2i(1);
  var d = 1.0;
  for (var y = -r; y < r; y++) { for (var x = -r; x < r; x++) {
    d = min(d, textureLoad(ldepth, clamp(c + vec2i(x, y), vec2i(0), dims), 0));
  }}
  zout[nodeIdx(i32(g.x), i32(g.y))] = select(cau.sMax - d * cau.sRange, EMPTY, d >= 1.0);
}

// binomial (1 4 6 4 1) pass along cau.dir, stopping at depth jumps
@compute @workgroup_size(8, 8)
fn smoothNodes(@builtin(global_invocation_id) g: vec3u) {
  if (g.x >= cau.nodes.x || g.y >= cau.nodes.y) { return; }
  let i = i32(g.x); let j = i32(g.y);
  let z = zAt(i, j);
  if (z <= EMPTY) { zout[nodeIdx(i, j)] = EMPTY; return; }
  var s = 6.0 * z; var w = 6.0;
  for (var sg = -1; sg <= 1; sg += 2) {
    let d = cau.dir * sg;
    let z1 = zAt(i + d.x, j + d.y);
    if (!joined(z, z1)) { continue; }
    s += 4.0 * z1; w += 4.0;
    let z2 = zAt(i + 2 * d.x, j + 2 * d.y);
    if (!joined(z1, z2)) { continue; }
    s += z2; w += 1.0;
  }
  zout[nodeIdx(i, j)] = s / w;
}

// refracted floor hit (xy) and straight floor hit (zw) per node
fn side(i: i32, j: i32, di: i32, dj: i32, z: f32) -> vec3f {
  let p = world(nodeAB(i, j), z);
  let zf = zAt(i + di, j + dj); let zb = zAt(i - di, j - dj);
  if (joined(z, zf) && joined(z, zb)) { return 0.5 * (world(nodeAB(i + di, j + dj), zf) - world(nodeAB(i - di, j - dj), zb)); }
  if (joined(z, zf)) { return world(nodeAB(i + di, j + dj), zf) - p; }
  if (joined(z, zb)) { return p - world(nodeAB(i - di, j - dj), zb); }
  return vec3f(0.0);
}
@compute @workgroup_size(8, 8)
fn refractNodes(@builtin(global_invocation_id) g: vec3u) {
  if (g.x >= cau.nodes.x || g.y >= cau.nodes.y) { return; }
  let i = i32(g.x); let j = i32(g.y);
  let ab = nodeAB(i, j);
  let o = straightFloor(ab);
  let z = zAt(i, j);
  var f = o;
  // light that reaches the water through a glass wall facing the light (the light-view "surface" is
  // then the water's side face at that wall) passes straight: the flat glass interface is ignored
  let pw = world(ab, z);
  let m = 4.0 * cau.radius;
  let throughWall = (cau.L.x > 0.0 && pw.x > cau.box.x - m) || (cau.L.x < 0.0 && pw.x < m)
                 || (cau.L.z > 0.0 && pw.z > cau.box.z - m) || (cau.L.z < 0.0 && pw.z < m);
  if (z > EMPTY && !throughWall) {
    let p = pw;
    let da = side(i, j, 1, 0, z);
    let db = side(i, j, 0, 1, z);
    var n = cau.L;
    let c = cross(da, db);
    if (dot(c, c) > 1e-12) { n = normalize(c); if (dot(n, cau.L) < 0.0) { n = -n; } }
    var t = refract(-cau.L, n, cau.eta);
    if (dot(t, t) < 1e-6 || t.y > -1e-3) { t = -cau.L; }
    if (p.y > 0.0) { f = fold((p + t * (-p.y / t.y)).xz, t); }
    else { f = foldStraight(o); }
  } else { f = foldStraight(o); }
  hits[nodeIdx(i, j)] = vec4f(f, o);
}`;
var CAU_MAP_WGSL = `${CAU}
@group(0) @binding(1) var<storage, read> zs: array<f32>;
@group(0) @binding(2) var<storage, read> hits: array<vec4f>;
fn toClip(xz: vec2f) -> vec4f { let t = (xz + cau.box.y) / (cau.box.xz + cau.box.y); return vec4f(t.x * 2.0 - 1.0, 1.0 - t.y * 2.0, 0.0, 1.0); }
fn zAt(i: i32, j: i32) -> f32 { if (!inGrid(i, j)) { return EMPTY; } return zs[nodeIdx(i, j)]; }

struct M { @builtin(position) pos: vec4f, @location(0) old: vec2f, @location(1) nw: vec2f }
// caustic mesh: two triangles per grid cell, no index buffer
@vertex fn vsMesh(@builtin(vertex_index) vi: u32) -> M {
  let tri = vi / 3u; let corner = vi % 3u; let cellIdx = tri / 2u;
  let ci = i32(cellIdx % (cau.nodes.x - 1u)); let cj = i32(cellIdx / (cau.nodes.x - 1u));
  var o = array<vec2i, 3>(vec2i(0, 0), vec2i(1, 0), vec2i(0, 1));
  if (tri % 2u == 1u) { o = array<vec2i, 3>(vec2i(1, 0), vec2i(1, 1), vec2i(0, 1)); }
  let z0 = zAt(ci + o[0].x, cj + o[0].y); let z1 = zAt(ci + o[1].x, cj + o[1].y); let z2 = zAt(ci + o[2].x, cj + o[2].y);
  // all water and connected: refracted; otherwise (no water, edges, jumps) the light passes straight
  let water = z0 > EMPTY && z1 > EMPTY && z2 > EMPTY
    && abs(z0 - z1) < cau.jump && abs(z1 - z2) < cau.jump && abs(z2 - z0) < cau.jump;
  let h = hits[nodeIdx(ci + o[corner].x, cj + o[corner].y)];
  let nw = select(foldStraight(h.zw), h.xy, water);
  return M(toClip(nw), h.zw, nw);
}
@fragment fn fsMesh(in: M) -> @location(0) vec4f {
  let a0 = abs(determinant(mat2x2f(dpdx(in.old), dpdy(in.old))));
  let a1 = abs(determinant(mat2x2f(dpdx(in.nw), dpdy(in.nw))));
  return vec4f(min(a0 / max(a1, 1e-12), 12.0), 0.0, 0.0, 0.0);
}

// photon splats: one Gaussian per node at its (refracted) floor hit
struct S { @builtin(position) pos: vec4f, @location(0) d: vec2f, @location(1) e: f32, @location(2) sigma: f32 }
// where node (i, j)'s light lands (map coordinates)
fn land(i: i32, j: i32) -> vec2f { let h = hits[nodeIdx(i, j)]; return select(foldStraight(h.zw), h.xy, zAt(i, j) > EMPTY); }
@vertex fn vsSplat(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> S {
  var corners = array<vec2f, 6>(vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0),
                                vec2f(-1.0, -1.0), vec2f(1.0, 1.0), vec2f(-1.0, 1.0));
  let k = corners[vi];
  let i = i32(ii % cau.nodes.x); let j = i32(ii / cau.nodes.x);
  let h = hits[ii];
  let p = land(i, j);
  // energy: the node's cell on the floor in floor-map texels² (light 1 per unit area)
  let ex = select(hits[nodeIdx(i - 1, j)].zw, hits[nodeIdx(i + 1, j)].zw, i + 1 < i32(cau.nodes.x));
  let ey = select(hits[nodeIdx(i, j - 1)].zw, hits[nodeIdx(i, j + 1)].zw, j + 1 < i32(cau.nodes.y));
  let px = cau.fsize / (cau.box.xz + cau.box.y); // map texels per metre
  let cellArea = abs(determinant(mat2x2f((ex - h.zw) * px, (ey - h.zw) * px)));
  // adaptive width: σ follows the spacing of the neighbours' landing points relative to straight light,
  // so focused light stays sharp and light spread over a wall at a grazing angle stays smooth
  let i1 = select(i - 1, i + 1, i + 1 < i32(cau.nodes.x)); let j1 = select(j - 1, j + 1, j + 1 < i32(cau.nodes.y));
  let landArea = abs(determinant(mat2x2f((land(i1, j) - p) * px, (land(i, j1) - p) * px)));
  let sigma = cau.splat * clamp(sqrt(landArea / max(cellArea, 1e-6)), 0.5, 2.5);
  let r = 3.0 * sigma; // quad half-size in texels
  let c = toClip(p);
  return S(vec4f(c.xy + k * r / cau.fsize * 2.0, 0.0, 1.0), k * r, cellArea, sigma);
}
@fragment fn fsSplat(in: S) -> @location(0) vec4f {
  let s2 = in.sigma * in.sigma;
  let w = exp(-dot(in.d, in.d) / (2.0 * s2)) / (6.2831853 * s2);
  return vec4f(in.e * w, 0.0, 0.0, 0.0);
}`;
// src/tslCaustics.ts
var { Fn, If, Loop, int, uint, float, vec2, vec3, vec4, ivec2, uniform, storage, textureLoad, select, clamp, min, abs, ceil, normalize, cross: cross$1, dot: dot$1, refract, globalId } = TSL;
var EMPTY = -1e9;
var TslCaustics = class {
	kernels = {};
	L = uniform(new Vector3());
	u = uniform(new Vector3());
	v = uniform(new Vector3());
	box = uniform(new Vector3());
	o = uniform(new Vector2());
	ext = uniform(new Vector2());
	lsize = uniform(new Vector2());
	radius = uniform(0);
	sMax = uniform(0);
	sRange = uniform(0);
	cell = uniform(4);
	jump = uniform(0);
	eta = uniform(1 / 1.33);
	nx = uniform(0, "uint");
	ny = uniform(0, "uint");
	constructor(a, depth, nodes) {
		const P = this;
		const n = nodes[0] * nodes[1];
		const F = (name) => storage(a[name], "float", n);
		const W = 8;
		const disp = (k) => k.compute([
			Math.ceil(nodes[0] / W),
			Math.ceil(nodes[1] / W),
			1
		], [
			W,
			W,
			1
		]);
		const helpers = (zin) => {
			const inGrid = (i, j) => i.greaterThanEqual(0).and(j.greaterThanEqual(0)).and(i.lessThan(int(P.nx))).and(j.lessThan(int(P.ny)));
			const idx = (i, j) => uint(j).mul(P.nx).add(uint(i));
			const zAt = (i, j) => select(inGrid(i, j), zin.element(select(inGrid(i, j), idx(i, j), uint(0))), float(EMPTY));
			const joined = (x, y) => x.greaterThan(EMPTY).and(y.greaterThan(EMPTY)).and(abs(x.sub(y)).lessThan(P.jump));
			return {
				inGrid,
				idx,
				zAt,
				joined
			};
		};
		const nodeAB = (i, j) => P.o.add(vec2(float(i), float(j)).mul(P.cell).div(P.lsize).mul(P.ext));
		const world = (ab, s) => P.u.mul(ab.x).add(P.v.mul(ab.y)).add(P.L.mul(s));
		const fold = (f, t) => {
			const sx = select(f.x.lessThan(0).and(t.x.lessThan(0)), f.x.div(t.x), float(0)).toVar();
			const sz = select(f.y.lessThan(0).and(t.z.lessThan(0)), f.y.div(t.z), float(0)).toVar();
			const s = sx.max(sz).toVar();
			const out = vec2(f).toVar();
			If(s.greaterThan(0), () => {
				const q = vec3(f.x, 0, f.y).sub(t.mul(s)).toVar();
				If(sx.greaterThanEqual(sz), () => {
					out.assign(vec2(q.y.negate(), q.z));
				}).Else(() => {
					out.assign(vec2(q.x, q.y.negate()));
				});
			});
			return out;
		};
		const straightFloor = (ab) => {
			const s0 = ab.x.mul(P.u.y).add(ab.y.mul(P.v.y)).negate().div(P.L.y);
			return world(ab, s0).xz;
		};
		{
			const zout = F("zA");
			this.kernels.init = disp(Fn(() => {
				const gx = globalId.x, gy = globalId.y;
				If(gx.lessThan(P.nx).and(gy.lessThan(P.ny)), () => {
					const cx = int(float(gx).mul(P.cell)), cy = int(float(gy).mul(P.cell));
					const r = int(ceil(P.cell.mul(.5))).toVar();
					const dx = int(P.lsize.x).sub(1), dy = int(P.lsize.y).sub(1);
					const d = float(1).toVar();
					Loop({
						start: r.negate(),
						end: r,
						type: "int",
						name: "y"
					}, ({ y }) => {
						Loop({
							start: r.negate(),
							end: r,
							type: "int",
							name: "x"
						}, ({ x }) => {
							const p = clamp(ivec2(cx.add(x), cy.add(y)), ivec2(0, 0), ivec2(dx, dy));
							d.assign(min(d, textureLoad(depth, p, int(0)).x));
						});
					});
					zout.element(gy.mul(P.nx).add(gx)).assign(select(d.greaterThanEqual(1), float(EMPTY), P.sMax.sub(d.mul(P.sRange))));
				});
			})());
		}
		const smooth = (src, dst, ddx, ddy) => {
			const zin = F(src), zout = F(dst);
			const H = helpers(zin);
			return disp(Fn(() => {
				const gx = globalId.x, gy = globalId.y;
				If(gx.lessThan(P.nx).and(gy.lessThan(P.ny)), () => {
					const i = int(gx).toVar(), j = int(gy).toVar();
					const z = H.zAt(i, j).toVar();
					If(z.lessThanEqual(EMPTY), () => {
						zout.element(H.idx(i, j)).assign(EMPTY);
					}).Else(() => {
						const s = z.mul(6).toVar(), w = float(6).toVar();
						for (const sg of [-1, 1]) {
							const dx = ddx * sg, dy = ddy * sg;
							const z1 = H.zAt(i.add(dx), j.add(dy)).toVar();
							If(H.joined(z, z1), () => {
								s.addAssign(z1.mul(4));
								w.addAssign(4);
								const z2 = H.zAt(i.add(2 * dx), j.add(2 * dy)).toVar();
								If(H.joined(z1, z2), () => {
									s.addAssign(z2);
									w.addAssign(1);
								});
							});
						}
						zout.element(H.idx(i, j)).assign(s.div(w));
					});
				});
			})());
		};
		this.kernels.smoothX = smooth("zA", "zB", 1, 0);
		this.kernels.smoothY = smooth("zB", "zA", 0, 1);
		{
			const zin = F("zA"), hits = storage(a.hits, "vec4", n);
			const H = helpers(zin);
			const side = (i, j, di, dj, z) => {
				const p = world(nodeAB(i, j), z).toVar();
				const fi = i.add(di), fj = j.add(dj), bi = i.sub(di), bj = j.sub(dj);
				const zf = H.zAt(fi, fj).toVar(), zb = H.zAt(bi, bj).toVar();
				const jf = H.joined(z, zf).toVar(), jb = H.joined(z, zb).toVar();
				const out = vec3(0).toVar();
				If(jf.and(jb), () => {
					out.assign(world(nodeAB(fi, fj), zf).sub(world(nodeAB(bi, bj), zb)).mul(.5));
				}).ElseIf(jf, () => {
					out.assign(world(nodeAB(fi, fj), zf).sub(p));
				}).ElseIf(jb, () => {
					out.assign(p.sub(world(nodeAB(bi, bj), zb)));
				});
				return out;
			};
			this.kernels.refract = disp(Fn(() => {
				const gx = globalId.x, gy = globalId.y;
				If(gx.lessThan(P.nx).and(gy.lessThan(P.ny)), () => {
					const i = int(gx).toVar(), j = int(gy).toVar();
					const ab = nodeAB(i, j).toVar();
					const o = straightFloor(ab).toVar();
					const z = H.zAt(i, j).toVar();
					const f = vec2(o).toVar();
					const pw = world(ab, z).toVar();
					const m = P.radius.mul(4);
					const throughWall = P.L.x.greaterThan(0).and(pw.x.greaterThan(P.box.x.sub(m))).or(P.L.x.lessThan(0).and(pw.x.lessThan(m))).or(P.L.z.greaterThan(0).and(pw.z.greaterThan(P.box.z.sub(m)))).or(P.L.z.lessThan(0).and(pw.z.lessThan(m)));
					If(z.greaterThan(EMPTY).and(throughWall.not()), () => {
						const da = side(i, j, 1, 0, z), db = side(i, j, 0, 1, z);
						const nn = vec3(P.L).toVar();
						const c = cross$1(da, db).toVar();
						If(dot$1(c, c).greaterThan(1e-12), () => {
							nn.assign(normalize(c));
							If(dot$1(nn, P.L).lessThan(0), () => {
								nn.assign(nn.negate());
							});
						});
						const t = refract(P.L.negate(), nn, P.eta).toVar();
						If(dot$1(t, t).lessThan(1e-6).or(t.y.greaterThan(-.001)), () => {
							t.assign(P.L.negate());
						});
						If(pw.y.greaterThan(0), () => {
							f.assign(fold(pw.add(t.mul(pw.y.negate().div(t.y))).xz, t));
						}).Else(() => {
							f.assign(fold(o, P.L.negate()));
						});
					}).Else(() => {
						f.assign(fold(o, P.L.negate()));
					});
					hits.element(H.idx(i, j)).assign(vec4(f, o));
				});
			})());
		}
	}
};
// src/caustics.ts
var dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
var cross = (a, b) => [
	a[1] * b[2] - a[2] * b[1],
	a[2] * b[0] - a[0] * b[2],
	a[0] * b[1] - a[1] * b[0]
];
var norm = (a) => {
	const l = Math.hypot(...a);
	return [
		a[0] / l,
		a[1] / l,
		a[2] / l
	];
};
/**
* Caustics on the tank floor (see shaders/caustics.ts): light-view depth map of the particles,
* a smoothed node grid on it, refraction to the floor, and a floor-space caustic map drawn either
* as a caustic mesh (mode 1) or as photon splats (mode 2). The scene pass multiplies the floor by it.
*/
var Caustics = class {
	device;
	sim;
	renderer;
	/** light-map width in texels (height follows the aspect of the tank's light-space footprint) */
	lightWidth = 512;
	/** node spacing in light-map texels */
	cellPx = 4;
	/** binomial smoothing passes (X + Y each) */
	iterations = 3;
	/** floor map texels per metre */
	floorRes = 256;
	/** splat σ in node spacings on the floor (mode 2) */
	splatRel = .6;
	map;
	/** the caustic map as a three.js render target (when built with a renderer); both paths draw into it */
	mapRT;
	/** TSL raster passes (light depth, splats, caustic mesh) as three.js scenes */
	scenes;
	/** draw the light depth and the map with the three.js scenes (else the WGSL pipelines) */
	tslRaster = true;
	clearTmp = new Color();
	fsize;
	lsize;
	nodes;
	depth;
	uX;
	uY;
	zA;
	zB;
	hits;
	pDepth;
	pMesh;
	pSplat;
	pInit;
	pSmooth;
	pRefract;
	bg = {};
	/** TSL node passes (tslCaustics.ts), when built with a renderer */
	tsl;
	/** run the node passes in TSL (default when available); false: the WGSL reference */
	tslPasses = true;
	depthRT;
	L;
	u;
	v;
	o;
	ext;
	sMax;
	sRange;
	/**
	* device: the WGSL passes (omit for TSL only, then renderer and posAttr are required and nothing
	* uses three.js internals); renderer + posAttr: the TSL passes and three.js scenes.
	*/
	constructor(device, sim, lightDir, renderer, posAttr) {
		this.device = device;
		this.sim = sim;
		this.renderer = renderer;
		const d = device, box = sim.box;
		const q = new URLSearchParams(location.search);
		if (q.has("cc")) this.cellPx = Number(q.get("cc"));
		if (q.has("ci")) this.iterations = Number(q.get("ci"));
		if (q.has("cw")) this.lightWidth = Number(q.get("cw"));
		this.box = box;
		this.frame(lightDir);
		this.lsize = [this.lightWidth, Math.round(this.lightWidth * this.ext[1] / this.ext[0])];
		this.nodes = [Math.ceil(this.lsize[0] / this.cellPx) + 1, Math.ceil(this.lsize[1] / this.cellPx) + 1];
		this.fsize = [Math.round((box[0] + box[1]) * this.floorRes), Math.round((box[2] + box[1]) * this.floorRes)];
		const backend = device ? renderer?.backend : void 0;
		if (renderer) {
			const dt = new DepthTexture(this.lsize[0], this.lsize[1], FloatType);
			this.depthRT = new RenderTarget(this.lsize[0], this.lsize[1], {
				depthTexture: dt,
				depthBuffer: true
			});
			renderer.initRenderTarget(this.depthRT);
			if (backend) this.depth = backend.get(dt).texture;
		} else this.depth = d.createTexture({
			label: "cauDepth",
			size: this.lsize,
			format: "depth32float",
			usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING
		});
		if (renderer) {
			this.mapRT = new RenderTarget(this.fsize[0], this.fsize[1], {
				type: HalfFloatType,
				format: RedFormat,
				depthBuffer: false,
				magFilter: LinearFilter,
				minFilter: LinearFilter,
				generateMipmaps: false
			});
			renderer.initRenderTarget(this.mapRT);
			if (backend) this.map = backend.get(this.mapRT.texture).texture;
		} else this.map = d.createTexture({
			label: "causticMap",
			size: this.fsize,
			format: "r16float",
			usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC
		});
		const nn = this.nodes[0] * this.nodes[1];
		const attrs = {};
		const st = (size, name) => {
			if (!renderer) return d.createBuffer({
				size,
				usage: GPUBufferUsage.STORAGE
			});
			const a = new StorageBufferAttribute(new Float32Array(size / 4), size / 4 / nn);
			attrs[name] = a;
			if (!backend) return void 0;
			backend.createStorageAttribute(a);
			return backend.get(a).buffer;
		};
		this.zA = st(nn * 4, "zA");
		this.zB = st(nn * 4, "zB");
		this.hits = st(nn * 16, "hits");
		if (this.depthRT) {
			this.tsl = new TslCaustics(attrs, this.depthRT.depthTexture, this.nodes);
			if (posAttr) this.scenes = new CausticScenes(posAttr, sim.n, attrs.zA, attrs.hits, this.nodes);
		}
		if (!device) {
			this.tslPasses = this.tslRaster = true;
			return;
		}
		const uni = () => d.createBuffer({
			size: 128,
			usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
		});
		this.uX = uni();
		this.uY = uni();
		const dm = d.createShaderModule({
			label: "cauDepth",
			code: CAU_DEPTH_WGSL
		});
		this.pDepth = d.createRenderPipeline({
			label: "cauDepth",
			layout: "auto",
			vertex: {
				module: dm,
				entryPoint: "vs"
			},
			fragment: {
				module: dm,
				entryPoint: "fs",
				targets: []
			},
			depthStencil: {
				format: "depth32float",
				depthWriteEnabled: true,
				depthCompare: "less"
			}
		});
		const nm = d.createShaderModule({
			label: "cauNodes",
			code: CAU_NODES_WGSL
		});
		const comp = (e) => d.createComputePipeline({
			label: "cau." + e,
			layout: "auto",
			compute: {
				module: nm,
				entryPoint: e
			}
		});
		this.pInit = comp("init");
		this.pSmooth = comp("smoothNodes");
		this.pRefract = comp("refractNodes");
		const mm = d.createShaderModule({
			label: "cauMap",
			code: CAU_MAP_WGSL
		});
		const additive = {
			format: "r16float",
			blend: {
				color: {
					srcFactor: "one",
					dstFactor: "one"
				},
				alpha: {
					srcFactor: "one",
					dstFactor: "one"
				}
			}
		};
		const mapPipe = (v, f) => d.createRenderPipeline({
			label: "cau." + v,
			layout: "auto",
			vertex: {
				module: mm,
				entryPoint: v
			},
			fragment: {
				module: mm,
				entryPoint: f,
				targets: [additive]
			},
			primitive: { cullMode: "none" }
		});
		this.pMesh = mapPipe("vsMesh", "fsMesh");
		this.pSplat = mapPipe("vsSplat", "fsSplat");
		const bg = (p, entries) => d.createBindGroup({
			layout: p.getBindGroupLayout(0),
			entries
		});
		const u = (b) => ({
			binding: 0,
			resource: { buffer: b }
		});
		const buf = (binding, b) => ({
			binding,
			resource: { buffer: b }
		});
		this.bg.depth = bg(this.pDepth, [u(this.uX), buf(1, sim.buffers.pos)]);
		this.bg.init = bg(this.pInit, [
			u(this.uX),
			{
				binding: 1,
				resource: this.depth.createView()
			},
			buf(3, this.zA)
		]);
		this.bg.x = bg(this.pSmooth, [
			u(this.uX),
			buf(2, this.zA),
			buf(3, this.zB)
		]);
		this.bg.y = bg(this.pSmooth, [
			u(this.uY),
			buf(2, this.zB),
			buf(3, this.zA)
		]);
		this.bg.refract = bg(this.pRefract, [
			u(this.uX),
			buf(2, this.zA),
			buf(4, this.hits)
		]);
		this.bg.mesh = bg(this.pMesh, [
			u(this.uX),
			buf(1, this.zA),
			buf(2, this.hits)
		]);
		this.bg.splat = bg(this.pSplat, [
			u(this.uX),
			buf(1, this.zA),
			buf(2, this.hits)
		]);
	}
	box;
	/** mirroring in x / z (1 = mirrored): the passes always see the light from +x, +z */
	flip = [0, 0];
	/** the light frame (L, u, v) and the tank's light-space bounds; the light comes from +x, +z after mirroring */
	frame(dir) {
		const box = this.box;
		this.flip = [dir[0] < 0 ? 1 : 0, dir[2] < 0 ? 1 : 0];
		const m = [
			Math.max(Math.abs(dir[0]), .001),
			dir[1],
			Math.max(Math.abs(dir[2]), .001)
		];
		this.L = norm(m);
		this.u = norm(cross([
			0,
			1,
			0
		], this.L));
		this.v = cross(this.L, this.u);
		const corners = [];
		for (const x of [0, box[0]]) for (const y of [0, box[1]]) for (const z of [0, box[2]]) corners.push([
			x,
			y,
			z
		]);
		const as = corners.map((c) => dot(c, this.u)), bs = corners.map((c) => dot(c, this.v)), ss = corners.map((c) => dot(c, this.L));
		const pad = .05;
		this.o = [Math.min(...as) - pad, Math.min(...bs) - pad];
		this.ext = [Math.max(...as) - this.o[0] + pad, Math.max(...bs) - this.o[1] + pad];
		this.sMax = Math.max(...ss) + pad;
		this.sRange = this.sMax - Math.min(...ss) + pad;
		if (this.lsize) {
			const want = this.lsize[1] / this.lsize[0];
			if (this.ext[1] / this.ext[0] < want) {
				const e = this.ext[0] * want;
				this.o[1] -= (e - this.ext[1]) / 2;
				this.ext[1] = e;
			} else {
				const e = this.ext[1] / want;
				this.o[0] -= (e - this.ext[0]) / 2;
				this.ext[0] = e;
			}
		}
	}
	/**
	* Points the light (direction towards the light, tank space). Any direction with y > 0 works;
	* returns false (and changes nothing) when it can't be used: light from below, or a mirrored
	* light on the WGSL reference passes.
	*/
	setLight(dir) {
		if (!(dir[1] > .001)) return false;
		if ((dir[0] < 0 || dir[2] < 0) && !(this.tslRaster && this.scenes)) return false;
		this.frame(dir);
		return true;
	}
	writeParams(radius, spray) {
		const mk = (dx, dy) => {
			const b = /* @__PURE__ */ new ArrayBuffer(128), f = new Float32Array(b), u = new Uint32Array(b), i = new Int32Array(b);
			f.set(this.L, 0);
			f[3] = radius;
			f.set(this.u, 4);
			f[7] = this.sMax;
			f.set(this.v, 8);
			f[11] = this.sRange;
			f.set(this.o, 12);
			f.set(this.ext, 14);
			f.set(this.sim.box, 16);
			f[19] = spray;
			f.set(this.lsize, 20);
			f[22] = this.cellPx;
			f[23] = 4 * radius;
			u[24] = this.nodes[0];
			u[25] = this.nodes[1];
			i[26] = dx;
			i[27] = dy;
			const spacing = this.cellPx * this.ext[0] / this.lsize[0] * this.floorRes / Math.max(this.L[1], .2);
			f.set(this.fsize, 28);
			f[30] = 1 / 1.33;
			f[31] = this.splatRel * spacing;
			return b;
		};
		if (this.tsl) {
			const t = this.tsl;
			t.L.value.fromArray(this.L);
			t.u.value.fromArray(this.u);
			t.v.value.fromArray(this.v);
			t.box.value.fromArray(this.sim.box);
			t.o.value.fromArray(this.o);
			t.ext.value.fromArray(this.ext);
			t.lsize.value.fromArray(this.lsize);
			t.radius.value = radius;
			t.sMax.value = this.sMax;
			t.sRange.value = this.sRange;
			t.cell.value = this.cellPx;
			t.jump.value = 4 * radius;
			t.nx.value = this.nodes[0];
			t.ny.value = this.nodes[1];
		}
		if (this.scenes) {
			const c = this.scenes;
			for (const k of [
				"L",
				"u",
				"v",
				"o",
				"ext",
				"fsize"
			]) c[k].value.fromArray(this[k]);
			c.box.value.fromArray(this.sim.box);
			const sp = this.cellPx * this.ext[0] / this.lsize[0] * this.floorRes / Math.max(this.L[1], .2);
			this.scenes.flip.value.fromArray(this.flip);
			Object.assign(this.scenes.radius, { value: radius });
			Object.assign(this.scenes.sMax, { value: this.sMax });
			Object.assign(this.scenes.sRange, { value: this.sRange });
			Object.assign(this.scenes.spray, { value: spray });
			Object.assign(this.scenes.splat, { value: this.splatRel * sp });
			Object.assign(this.scenes.nx, { value: this.nodes[0] });
			Object.assign(this.scenes.ny, { value: this.nodes[1] });
		}
		if (!this.device) return;
		this.device.queue.writeBuffer(this.uX, 0, mk(1, 0));
		this.device.queue.writeBuffer(this.uY, 0, mk(0, 1));
	}
	/**
	* mode 1: caustic mesh, 2: photon splats; the map then holds the relative irradiance on the floor
	* (1 = unchanged). WGSL passes go into `enc` (created when needed); three.js passes submit
	* themselves, after flushing it. Returns the encoder still to submit, if any.
	*/
	encode(enc, mode, timestampWrites, first) {
		const R = this.renderer, sc = this.tslRaster ? this.scenes : void 0;
		const E = () => enc ??= this.device.createCommandEncoder({ label: "fluid.caustics" });
		const flush = () => {
			if (enc) {
				this.device.queue.submit([enc.finish()]);
				enc = void 0;
			}
		};
		const draw = (rt, scene) => {
			flush();
			const prev = R.getRenderTarget(), auto = R.autoClear, alpha = R.getClearAlpha();
			R.getClearColor(this.clearTmp);
			R.setClearColor(0, 0);
			R.autoClear = true;
			R.setRenderTarget(rt);
			R.render(scene, passCamera);
			R.setRenderTarget(prev);
			R.autoClear = auto;
			R.setClearColor(this.clearTmp, alpha);
		};
		if (sc) draw(this.depthRT, sc.depthScene);
		else {
			const r = E().beginRenderPass({
				...first ? { timestampWrites: first } : {},
				colorAttachments: [],
				depthStencilAttachment: {
					view: this.depth.createView(),
					depthClearValue: 1,
					depthLoadOp: "clear",
					depthStoreOp: "store"
				}
			});
			r.setPipeline(this.pDepth);
			r.setBindGroup(0, this.bg.depth);
			r.draw(6, this.sim.n);
			r.end();
		}
		if (this.tsl && this.tslPasses) {
			flush();
			const k = this.tsl.kernels, list = [k.init];
			for (let i = 0; i < this.iterations; i++) list.push(k.smoothX, k.smoothY);
			list.push(k.refract);
			R.compute(list);
		} else this.encodeNodes(E(), timestampWrites);
		if (sc) {
			draw(this.mapRT, mode === 2 ? sc.splatScene : sc.meshScene);
			return enc;
		}
		const r = E().beginRenderPass({ colorAttachments: [{
			view: this.map.createView(),
			loadOp: "clear",
			storeOp: "store",
			clearValue: [
				0,
				0,
				0,
				0
			]
		}] });
		if (mode === 2) {
			r.setPipeline(this.pSplat);
			r.setBindGroup(0, this.bg.splat);
			r.draw(6, this.nodes[0] * this.nodes[1]);
		} else {
			r.setPipeline(this.pMesh);
			r.setBindGroup(0, this.bg.mesh);
			r.draw((this.nodes[0] - 1) * (this.nodes[1] - 1) * 6);
		}
		r.end();
		return enc;
	}
	/** the WGSL node passes (init, smoothing, refraction) */
	encodeNodes(enc, timestampWrites) {
		const gx = Math.ceil(this.nodes[0] / 8), gy = Math.ceil(this.nodes[1] / 8);
		const c = enc.beginComputePass(timestampWrites ? { timestampWrites } : {});
		c.setPipeline(this.pInit);
		c.setBindGroup(0, this.bg.init);
		c.dispatchWorkgroups(gx, gy);
		c.setPipeline(this.pSmooth);
		for (let k = 0; k < this.iterations; k++) {
			c.setBindGroup(0, this.bg.x);
			c.dispatchWorkgroups(gx, gy);
			c.setBindGroup(0, this.bg.y);
			c.dispatchWorkgroups(gx, gy);
		}
		c.setPipeline(this.pRefract);
		c.setBindGroup(0, this.bg.refract);
		c.dispatchWorkgroups(gx, gy);
		c.end();
	}
};
// src/causticsNode.ts
/**
* Photon-splat caustics (app `caus=2`; web/src/caustics.ts, unchanged) on the tank floor.
* The map is copied into a three.js texture each frame; `factor(positionWorld)` gives the relative
* irradiance (1 = unchanged) for any receiver material:
*   floorMaterial.colorNode = color(0x777766).mul(caustics.factor(positionWorld));
* The light can come from any direction above the horizon, in tank space; change it any frame with
* `setLightDirection(v)` or follow a DirectionalLight with `followLight(light)`. A direction that
* can't be used (light from below) warns once and turns the caustics off until a usable one is set.
*/
var FluidCaustics = class {
	renderer;
	fluid;
	caustics;
	/** the caustic map: the caustics' own render target texture, or a DataTexture copied into each frame (WGSL solver) */
	map;
	/** 0 off … 1 full */
	strength = uniform$5(1);
	/**
	* weak caustics fade out: brightness changes smaller than this (relative, e.g. 0.3 = ±30%) are
	* faded to none, so settled water's faint ripple bands vanish and the focused light of moving
	* water stays. 0 turns it off.
	*/
	calm = uniform$5(0);
	enabled = true;
	/** optional GPU timing (benchmarks): 'caustics.depth', 'caustics.nodes' (the splat pass is untimed) */
	profiler;
	toTank = uniform$5(new Matrix4());
	light = [
		0,
		1,
		0
	];
	usable = true;
	warned = false;
	/** a DirectionalLight (or any light with a target) to follow each update(); see followLight */
	follow;
	flip = uniform$5(new Vector2());
	target;
	/** 2 = photon splats (the default), 1 = caustic mesh */
	mode = 2;
	constructor(renderer, fluid, lightDir = [
		.4,
		.8,
		.35
	]) {
		this.renderer = renderer;
		this.fluid = fluid;
		this.caustics = new Caustics(fluid.wgsl ? fluid.device : void 0, fluid.sim, lightDir, fluid.tsl ? renderer : void 0, fluid.tsl?.buffers.attrs.pos);
		this.setLightDirection(lightDir);
		const [w, h] = this.caustics.fsize;
		if (this.caustics.mapRT) this.map = this.caustics.mapRT.texture;
		else {
			const m = new DataTexture(new Uint16Array(w * h), w, h, RedFormat, HalfFloatType);
			m.magFilter = m.minFilter = LinearFilter;
			m.needsUpdate = true;
			this.map = m;
		}
	}
	/**
	* Direction towards the light in tank space (the tank's own frame; world space for an unrotated
	* tank). Cheap: call it every frame if the light moves. Returns false (with one warning) when the
	* direction can't be used; the caustics are then off until a usable direction is set.
	*/
	setLightDirection(dir) {
		const d = Array.isArray(dir) ? dir : [
			dir.x,
			dir.y,
			dir.z
		];
		const l = Math.hypot(...d) || 1;
		const n = [
			d[0] / l,
			d[1] / l,
			d[2] / l
		];
		if (n[0] === this.light[0] && n[1] === this.light[1] && n[2] === this.light[2] && this.usable) return true;
		this.usable = this.caustics.setLight(n);
		if (!this.usable) {
			if (!this.warned) console.warn(`FluidCaustics: light direction (${n.map((x) => x.toFixed(2)).join(", ")}) unsupported (light from below${this.fluid.wgsl ? ", or mirrored on the WGSL passes" : ""}); caustics off`);
			this.warned = true;
			return false;
		}
		this.light = [
			this.caustics.flip[0] ? -n[0] : n[0],
			n[1],
			this.caustics.flip[1] ? -n[2] : n[2]
		];
		this.flip.value.set(this.caustics.flip[0], this.caustics.flip[1]);
		return true;
	}
	/**
	* Follow a light's direction each update(). Only the direction is used, never the position:
	* for a DirectionalLight (or any light with a target) it is position − target, in world space,
	* turned into tank space; for any other Object3D its world position seen from the world origin.
	* Moving light and target together changes nothing. Pass null to stop.
	*/
	followLight(light) {
		this.follow = light ?? void 0;
		return this;
	}
	/** a world position in tank space (TSL) */
	tankPosition(positionWorld) {
		return this.toTank.mul(vec4$5(positionWorld, 1)).xyz;
	}
	/** tank position mirrored like the caustic map (the light seen from +x, +z) */
	mapPosition(positionWorld) {
		const b = this.fluid.sim.box, p = this.tankPosition(positionWorld);
		return vec3$5(mix$3(p.x, float$5(b[0]).sub(p.x), this.flip.x), p.y, mix$3(p.z, float$5(b[2]).sub(p.z), this.flip.y));
	}
	/** relative irradiance at a world position: the floor inside the tank footprint, else 1 */
	/** 1 where `factor` applies (tank floor footprint), else 0; for debugging */
	insideNode(positionWorld) {
		const box = this.fluid.sim.box;
		const p = this.tankPosition(positionWorld);
		return p.x.greaterThan(0).and(p.z.greaterThan(0)).and(p.x.lessThan(box[0])).and(p.z.lessThan(box[2])).and(p.y.lessThan(.05)).select(1, 0);
	}
	/**
	* Relative irradiance (1 = unchanged) at a world position. receiver 'floor': the tank floor;
	* 'wallX0' / 'wallZ0': the x / z wall the light falls on (x = 0 for light from +x, x = box.x for
	* light from −x; elsewhere 1).
	*/
	factor(positionWorld, receiver = "floor") {
		const box = this.fluid.sim.box;
		const p = this.mapPosition(positionWorld);
		const h = box[1];
		const L = this.light;
		let u, inside, scale;
		if (receiver === "floor") {
			u = vec2$4(p.x, p.z);
			inside = p.x.greaterThan(0).and(p.z.greaterThan(0)).and(p.x.lessThan(box[0])).and(p.z.lessThan(box[2])).and(p.y.lessThan(.05));
			scale = 1;
		} else {
			const e2 = .025;
			u = receiver === "wallX0" ? vec2$4(p.y.negate(), p.z.max(e2)) : vec2$4(p.x.max(e2), p.y.negate());
			inside = p.y.greaterThan(0).and(p.y.lessThan(h)).and(receiver === "wallX0" ? p.x.lessThan(.05) : p.z.lessThan(.05));
			scale = L[1] / Math.max(receiver === "wallX0" ? L[0] : L[2], .05);
		}
		const t = u.add(h).div(vec2$4(box[0] + h, box[2] + h));
		const dev = texture(this.map, t).r.mul(scale).sub(1);
		const c = float$5(1).add(dev.mul(smoothstep$1(this.calm.mul(.5), this.calm.max(1e-4), dev.abs())));
		return inside.select(mix$3(float$5(1), c, this.strength), float$5(1));
	}
	/** Call once per frame after `fluid.step()` (the frame is FluidSimulation.frame). */
	update(frame = this.fluid.frame) {
		if (frame) {
			frame.updateWorldMatrix(true, false);
			this.toTank.value.copy(frame.matrixWorld).invert();
		}
		if (this.follow) {
			const f = this.follow;
			f.updateWorldMatrix(true, false);
			const a = new Vector3().setFromMatrixPosition(f.matrixWorld);
			if (f.target) {
				f.target.updateWorldMatrix(true, false);
				a.sub(new Vector3().setFromMatrixPosition(f.target.matrixWorld));
			}
			if (frame) a.transformDirection(this.toTank.value);
			this.setLightDirection(a);
		}
		if (!this.enabled || !this.usable) {
			this.strength.value = 0;
			return;
		}
		this.strength.value = 1;
		if (!this.target && !this.caustics.mapRT) {
			this.renderer.initTexture(this.map);
			this.target = this.renderer.backend.get(this.map).texture;
			if (!this.target) return;
		}
		this.caustics.writeParams(.6 * this.fluid.spacing, .3);
		let enc = this.caustics.encode(void 0, this.mode, this.profiler?.slot("caustics.nodes"), this.profiler?.slot("caustics.depth"));
		if (!this.caustics.mapRT) {
			enc ??= this.fluid.device.createCommandEncoder({ label: "fluid.caustics.copy" });
			enc.copyTextureToTexture({ texture: this.caustics.map }, { texture: this.target }, this.caustics.fsize);
		}
		if (enc) this.fluid.device.queue.submit([enc.finish()]);
	}
};
// src/quality.ts
var WINDOW_MS = 2e3;
var WARM_MS = 3e3;
var FluidQuality = class {
	steps;
	refreshMs;
	/** what was turned down so far */
	log = [];
	intervals = [];
	last = 0;
	windowStart = 0;
	start = performance.now();
	bad = 0;
	stats = {
		refreshMs: 0,
		missed: 0,
		median: 0
	};
	constructor(steps, refreshMs) {
		this.steps = steps;
		this.refreshMs = refreshMs;
	}
	/** The app's order: foam off, caustics off, then `onFewerParticles` (e.g. recreate the simulation with half). */
	static defaultSteps(o) {
		const s = [];
		if (o.foam) s.push({
			name: "foam off",
			apply: () => {
				o.foam.visible = false;
			}
		});
		if (o.caustics) s.push({
			name: "caustics off",
			apply: () => {
				o.caustics.enabled = false;
			}
		});
		if (o.onFewerParticles) s.push({
			name: "fewer particles",
			apply: o.onFewerParticles
		});
		return s;
	}
	/** The display's frame time, from idle animation frames (call before the simulation starts). */
	static async measureRefresh(frames = 30) {
		const t = [];
		await new Promise((done) => {
			const f = (now) => {
				t.push(now);
				if (t.length > frames) done();
				else requestAnimationFrame(f);
			};
			requestAnimationFrame(f);
		});
		const iv = t.slice(1).map((x, i) => x - t[i]).sort((a, b) => a - b);
		return iv[iv.length >> 1];
	}
	/** call once per animation frame */
	tick(now) {
		if (document.visibilityState !== "visible") {
			this.last = 0;
			return;
		}
		if (this.last) {
			const dt = now - this.last;
			if (dt < 250) this.intervals.push(dt);
		}
		this.last = now;
		if (now - this.start < WARM_MS) {
			this.windowStart = now;
			return;
		}
		if (now - this.windowStart < WINDOW_MS) return;
		const iv = this.intervals.sort((a, b) => a - b);
		this.intervals = [];
		this.windowStart = now;
		if (iv.length < 20) return;
		const missed = iv.filter((x) => x > this.refreshMs * 1.5).length / iv.length;
		this.stats = {
			refreshMs: +this.refreshMs.toFixed(2),
			missed: +missed.toFixed(3),
			median: +iv[iv.length >> 1].toFixed(2)
		};
		this.bad = missed > .15 ? this.bad + 1 : 0;
		if (this.bad >= 2) {
			this.bad = 0;
			this.stepDown();
		}
	}
	stepDown() {
		const s = this.steps.shift();
		if (!s) return;
		s.apply();
		this.log.push(s.name);
		console.log("[particle-fluids] quality: " + s.name, this.stats);
	}
};
// src/profiler.ts
/**
* Per-pass GPU timing with timestamp queries. Each labelled pass gets a begin/end pair; a label
* can occur several times per frame (e.g. a sim kernel per substep), and its times are summed.
*
*   prof.beginFrame();  …  pass = enc.beginComputePass({ timestampWrites: prof.slot('sim.lambda') });
*   prof.resolve(enc);  submit;  await prof.read();  prof.last → { 'sim.lambda': ms, … }
*/
var Profiler = class {
	capacity;
	qs;
	resolveBuf;
	readBuf;
	labels = [];
	copiedLabels = null;
	busy = false;
	/** ms per label for the most recently read frame */
	last = {};
	constructor(device, maxPasses = 512) {
		this.capacity = maxPasses;
		this.qs = device.createQuerySet({
			type: "timestamp",
			count: maxPasses * 2
		});
		this.resolveBuf = device.createBuffer({
			size: maxPasses * 16,
			usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC
		});
		this.readBuf = device.createBuffer({
			size: maxPasses * 16,
			usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ
		});
	}
	beginFrame() {
		this.labels = [];
	}
	/** timestampWrites for one pass (undefined once the query set is full) */
	slot(label) {
		const i = this.labels.length;
		if (i >= this.capacity) return void 0;
		this.labels.push(label);
		return {
			querySet: this.qs,
			beginningOfPassWriteIndex: 2 * i,
			endOfPassWriteIndex: 2 * i + 1
		};
	}
	resolve(enc) {
		const n = this.labels.length;
		if (!n || this.busy) {
			this.copiedLabels = null;
			return;
		}
		enc.resolveQuerySet(this.qs, 0, 2 * n, this.resolveBuf, 0);
		enc.copyBufferToBuffer(this.resolveBuf, 0, this.readBuf, 0, n * 16);
		this.copiedLabels = this.labels;
	}
	/** Map the frame resolved last; resolves true when `last` was updated (false if nothing was copied). */
	async read() {
		const labels = this.copiedLabels;
		if (!labels) return false;
		this.copiedLabels = null;
		this.busy = true;
		await this.readBuf.mapAsync(GPUMapMode.READ, 0, labels.length * 16);
		const t = new BigUint64Array(this.readBuf.getMappedRange(0, labels.length * 16));
		const out = {};
		labels.forEach((l, i) => {
			const a = t[2 * i], b = t[2 * i + 1];
			out[l] = (out[l] ?? 0) + (b > a ? Number(b - a) / 1e6 : 0);
		});
		this.readBuf.unmap();
		this.busy = false;
		this.last = out;
		return true;
	}
};
export { FluidCaustics, FluidFoam, FluidQuality, FluidSimulation, FluidSpheres, FluidSpray, FluidSurface, FluidUnsupportedError, FluidWaterMaterial, Profiler, appSky };

//# sourceMappingURL=index.js.map