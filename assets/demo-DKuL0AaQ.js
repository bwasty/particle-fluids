import"./modulepreload-polyfill-P2Xu9kJm.js";var e=`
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
  return q;
}
`,t={pos:`array<vec4f>`,vel:`array<vec4f>`,pred:`array<vec4f>`,posS:`array<vec4f>`,velS:`array<vec4f>`,predS:`array<vec4f>`,predL:`array<vec4f>`,foam:`array<f32>`,foamS:`array<f32>`,cellRank:`array<vec2u>`,cellStart:`array<u32>`,cellCount:`array<u32>`,blockSum:`array<u32>`,blockOff:`array<u32>`,aniso:`array<vec4f>`},n=(e,t)=>`
  {
    let ci = cellCoord(${e});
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
        ${t}
      }
    }}
  }`,r={predict:{bindings:[`pos:r`,`vel:rw`,`pred:rw`],limit:`p`,body:`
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
    pred[i] = vec4f(clampBox(x + v * params.dt, i), 0.0);`},clear:{bindings:[`cellCount:atomic`],limit:`c`,body:`atomicStore(&cellCount[i], 0u);`},count:{bindings:[`pred:r`,`cellRank:rw`,`cellCount:atomic`],limit:`p`,body:`
    let c = cellIndex(cellCoord(pred[i].xyz));
    cellRank[i] = vec2u(c, atomicAdd(&cellCount[c], 1u));`},scatter:{bindings:[`pos:r`,`vel:r`,`pred:r`,`cellRank:r`,`cellStart:r`,`posS:rw`,`velS:rw`,`predS:rw`],limit:`p`,body:`
    let cr = cellRank[i];
    let j = cellStart[cr.x] + cr.y;
    posS[j] = pos[i];
    velS[j] = vel[i];
    predS[j] = pred[i];`},scatterFoam:{bindings:[`foam:r`,`cellRank:r`,`cellStart:r`,`foamS:rw`],limit:`p`,body:`
    let cr = cellRank[i];
    foamS[cellStart[cr.x] + cr.y] = foam[i];`},lambda:{bindings:[`predS:r`,`cellStart:r`,`cellCount:r`,`predL:rw`],limit:`p`,body:`
    let pi = predS[i].xyz;
    let h2 = params.h * params.h;
    var rho = 0.0;
    var gsum = vec3f(0.0);
    var gsq = 0.0;
    ${n(`pi`,`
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
    predL[i] = vec4f(pi, -C / (gsq + dot(gsum, gsum) + params.eps));`},delta:{bindings:[`predL:r`,`cellStart:r`,`cellCount:r`,`predS:rw`],limit:`p`,body:`
    let own = predL[i];
    let pi = own.xyz;
    let li = own.w;
    let h2 = params.h * params.h;
    var d = vec3f(0.0);
    ${n(`pi`,`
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
    predS[i] = vec4f(clampBox(pi + d, i), 0.0);`},velUpdate:{bindings:[`posS:r`,`predS:r`,`velS:rw`],limit:`p`,body:`
    velS[i] = vec4f((predS[i].xyz - posS[i].xyz) / params.dt, velS[i].w);`},final:{bindings:[`predS:r`,`velS:r`,`cellStart:r`,`cellCount:r`,`foamS:r`,`pos:rw`,`vel:rw`,`foam:rw`],limit:`p`,body:`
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
    ${n(`pi`,`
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
    pos[i] = vec4f(pi, rho / params.rho0); // w: density ratio (renderer: isolated particles = spray)`},aniso:{bindings:[`pos:r`,`cellStart:r`,`cellCount:r`,`aniso:rw`],limit:`p`,body:`
    let xi = pos[i].xyz;
    let r = params.h;
    var sw = 0.0; var sx = vec3f(0.0); var cnt = 0u;
    ${n(`xi`,`
        let d = distance(pos[j].xyz, xi);
        if (d < r) { let q = d / r; let w = 1.0 - q * q * q; sw += w; sx += w * pos[j].xyz; cnt++; }`)}
    let xw = sx / sw;
    var C = mat3x3f(vec3f(0.0), vec3f(0.0), vec3f(0.0));
    ${n(`xi`,`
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
    aniso[4u * i + 3u] = vec4f(G[0].z, G[1].z, G[2].z, ext.z);`}};r.copyPred={bindings:[`pos:r`,`pred:rw`],limit:`p`,body:`pred[i] = pos[i];`},r.anisoS={...r.aniso,bindings:[`pos:r`,`posS:r`,`cellStart:r`,`cellCount:r`,`aniso:rw`],body:r.aniso.body.replaceAll(`pos[j]`,`posS[j]`)};function i(e,n){let[r,i]=e.split(`:`),a=i===`atomic`?`array<atomic<u32>>`:t[r];return`@group(0) @binding(${n}) var<storage, ${i===`r`?`read`:`read_write`}> ${r}: ${a};`}var a={ta:[10,25],ke:[1,4],rate:8,life:2,debug:0};function o(t){let n=t.bindings.map((e,t)=>i(e,t+1)).join(`
`),r=t.limit===`p`?`params.numParticles`:`params.numCells`;return`${e}
const FOAM_TA = vec2f(${a.ta[0].toFixed(4)}, ${a.ta[1].toFixed(4)});
const FOAM_KE = vec2f(${a.ke[0].toFixed(4)}, ${a.ke[1].toFixed(4)});
const FOAM_RATE = ${a.rate.toFixed(4)};
const FOAM_LIFE = ${a.life.toFixed(4)};
const FOAM_DEBUG = ${a.debug|0}; // 1: foam = trapped-air potential, 2: kinetic energy (calibration)
${n}
@compute @workgroup_size(128)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (i >= ${r}) { return; }
  ${t.body}
}`}var s=1024,c=t=>`${e}
${t.map((e,t)=>i(e,t+1)).join(`
`)}
var<workgroup> part: array<u32, 256>;`,l=`
  for (var off = 1u; off < 256u; off = off << 1u) {
    var v = 0u;
    if (t >= off) { v = part[t - off]; }
    workgroupBarrier();
    part[t] += v;
    workgroupBarrier();
  }`,u=[{name:`scanReduce`,bindings:[`cellCount:r`,`blockSum:rw`],limit:`b`,source:``},{name:`scanBlocks`,bindings:[`blockSum:r`,`blockOff:rw`],limit:`one`,source:``},{name:`scanApply`,bindings:[`cellCount:r`,`blockOff:r`,`cellStart:rw`],limit:`b`,source:``}];u[0].source=`${c(u[0].bindings)}
@compute @workgroup_size(256)
fn main(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) t: u32) {
  let base = wg.x * ${s}u + t * 4u;
  var s = 0u;
  for (var k = 0u; k < 4u; k++) { if (base + k < params.numCells) { s += cellCount[base + k]; } }
  part[t] = s;
  workgroupBarrier();
  for (var off = 128u; off > 0u; off = off >> 1u) {
    if (t < off) { part[t] += part[t + off]; }
    workgroupBarrier();
  }
  if (t == 0u) { blockSum[wg.x] = part[0]; }
}`,u[1].source=`${c(u[1].bindings)}
@compute @workgroup_size(256)
fn main(@builtin(local_invocation_index) t: u32) {
  let n = (params.numCells + 1023u) / ${s}u;
  let chunk = (n + 255u) / 256u;
  let b = t * chunk;
  let e = min(b + chunk, n);
  var s = 0u;
  for (var k = b; k < e; k++) { s += blockSum[k]; }
  part[t] = s;
  workgroupBarrier();${l}
  var acc = 0u;
  if (t > 0u) { acc = part[t - 1u]; }
  for (var k = b; k < e; k++) {
    blockOff[k] = acc;
    acc += blockSum[k];
  }
}`,u[2].source=`${c(u[2].bindings)}
@compute @workgroup_size(256)
fn main(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) t: u32) {
  let base = wg.x * ${s}u + t * 4u;
  var c: array<u32, 4>;
  var s = 0u;
  for (var k = 0u; k < 4u; k++) {
    c[k] = select(0u, cellCount[base + k], base + k < params.numCells);
    s += c[k];
  }
  part[t] = s;
  workgroupBarrier();${l}
  var acc = blockOff[wg.x];
  if (t > 0u) { acc += part[t - 1u]; }
  for (var k = 0u; k < 4u; k++) {
    if (base + k < params.numCells) { cellStart[base + k] = acc; }
    acc += c[k];
  }
}`;var d=class{device;n;d;h;rho0;gridDim;numCells;cell;box;buffers={};substeps;iterations;epsRel=.1;scorrRel=.02;xsph=.05;omega=1;vorticity=.4;gravity=[0,-9.81,0];obstacle=[0,0,0,0];pump=[0,0,0,0];pumpTop=.15;params;paramData=new ArrayBuffer(176);f32=new Float32Array(this.paramData);u32=new Uint32Array(this.paramData);passes={};initial;denom;constructor(e,t){this.device=e;let{box:n,block:i}=t;this.box=n,this.substeps=t.substeps,this.iterations=t.iterations;let c=t.blocks??[{o:[0,0,0],s:i}],l=c.reduce((e,t)=>e+t.s[0]*t.s[1]*t.s[2],0),d=Math.cbrt(l/t.targetCount),f=c.map(e=>e.s.map(e=>Math.max(1,Math.floor(e/d))));this.n=f.reduce((e,[t,n,r])=>e+t*n*r,0),this.d=d,this.h=2*d,this.cell=this.h/(t.cellDiv??1),this.gridDim=n.map(e=>Math.ceil(e/this.cell)),this.numCells=this.gridDim[0]*this.gridDim[1]*this.gridDim[2];let m=new Float32Array(this.n*4),h=0,g=12345,_=()=>((g=g*1664525+0x3c6ef35f>>>0)/4294967296-.5)*.02*d;c.forEach((e,t)=>{let[n,r,i]=f[t];for(let t=0;t<i;t++)for(let i=0;i<r;i++)for(let r=0;r<n;r++)m[h++]=e.o[0]+(r+.5)*d+_(),m[h++]=e.o[1]+(i+.5)*d+_(),m[h++]=e.o[2]+(t+.5)*d+_(),m[h++]=0}),this.initial=m;let{rho0:v,denom:y}=p(d,this.h);this.rho0=v,this.denom=y;let b=this.n*16,x=(t,n)=>{this.buffers[t]=e.createBuffer({label:t,size:Math.max(16,n),usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC})};for(let e of[`pos`,`vel`,`pred`,`posS`,`velS`,`predS`,`predL`])x(e,b);x(`foam`,this.n*4),x(`foamS`,this.n*4),x(`aniso`,this.n*64),x(`cellRank`,this.n*8),x(`cellStart`,this.numCells*4),x(`cellCount`,this.numCells*4);let S=Math.ceil(this.numCells/s);x(`blockSum`,S*4),x(`blockOff`,S*4),this.params=e.createBuffer({label:`simParams`,size:176,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});let C=typeof location<`u`?new URLSearchParams(location.search):new URLSearchParams,w=(e,t)=>C.get(e)?.split(`,`).map(Number)??t;a.ta=w(`fta`,a.ta),a.ke=w(`fke`,a.ke),C.has(`fr`)&&(a.rate=Number(C.get(`fr`))),C.has(`fl`)&&(a.life=Number(C.get(`fl`))),C.has(`fdbg`)&&(a.debug=Number(C.get(`fdbg`)));for(let[e,t]of Object.entries(r))this.passes[e]=this.makePass(e,o(t),t.bindings,t.limit);for(let e of u)this.passes[e.name]=this.makePass(e.name,e.source,e.bindings,e.limit);this.reset(),this.writeParams([0,0,0],[0,0,0],0,1/60)}makePass(e,t,n,r){let i=this.device.createShaderModule({label:e,code:t}),a=this.device.createComputePipeline({label:e,layout:`auto`,compute:{module:i,entryPoint:`main`}}),o=[{binding:0,resource:{buffer:this.params}}];return n.forEach((e,t)=>o.push({binding:t+1,resource:{buffer:this.buffers[e.split(`:`)[0]]}})),{pipeline:a,bindGroup:this.device.createBindGroup({label:e,layout:a.getBindGroupLayout(0),entries:o}),limit:r}}reset(){this.device.queue.writeBuffer(this.buffers.pos,0,this.initial),this.device.queue.writeBuffer(this.buffers.vel,0,new Float32Array(this.n*4)),this.device.queue.writeBuffer(this.buffers.foam,0,new Float32Array(this.n))}writeParams(e,t,n,r){let i=this.f32,a=this.u32,o=this.h,s=r/this.substeps;i.set(this.box,0),i[3]=o,i.set(this.gravity,4),i[7]=s,i.set(e,8),i[11]=.25,i.set(t,12),i[15]=n,a.set(this.gridDim,16),a[19]=this.n,i[20]=this.rho0,i[21]=this.epsRel*this.denom,i[22]=this.scorrRel/this.denom,i[23]=this.xsph,i[24]=315/(64*Math.PI*o**9),i[25]=45/(Math.PI*o**6),i[26]=f(.2*o,o),i[27]=.5*this.d,a[28]=this.numCells,i[29]=.5*o/s*4,i[30]=.5*this.d,i[31]=this.cell,i[32]=this.omega,i[33]=this.vorticity,i[34]=this.pumpTop,i.set(this.obstacle,36),i.set(this.pump,40),this.device.queue.writeBuffer(this.params,0,this.paramData)}schedule(){let e=[];for(let t=0;t<this.substeps;t++){e.push(`predict`,`clear`,`count`,`scanReduce`,`scanBlocks`,`scanApply`,`scatter`,`scatterFoam`);for(let t=0;t<this.iterations;t++)e.push(`lambda`,`delta`);e.push(`velUpdate`,`final`)}return e}dispatch(e,t){let n=this.passes[t],r=n.limit===`one`?1:n.limit===`b`?Math.ceil(this.numCells/s):Math.ceil((n.limit===`p`?this.n:this.numCells)/128);e.setPipeline(n.pipeline),e.setBindGroup(0,n.bindGroup),e.dispatchWorkgroups(r)}encodeAniso(e){if(this.posSorted)this.dispatch(e,`aniso`);else for(let t of[`copyPred`,`clear`,`count`,`scanReduce`,`scanBlocks`,`scanApply`,`scatter`,`anisoS`])this.dispatch(e,t)}posSorted=!0;encode(e){for(let t of this.schedule())this.dispatch(e,t)}encodeProfiled(e,t){for(let n of this.schedule()){let r=e.beginComputePass({timestampWrites:t.slot(`sim.`+n)});this.dispatch(r,n),r.end()}}};function f(e,t){let n=t*t-e*e;return n>0?315/(64*Math.PI*t**9)*n*n*n:0}function p(e,t){let n=Math.ceil(t/e),r=0,i=[];for(let a=-n;a<=n;a++)for(let o=-n;o<=n;o++)for(let s=-n;s<=n;s++){let n=s*e,c=o*e,l=a*e,u=Math.hypot(n,c,l);if(!(u>=t)&&(r+=f(u,t),u>0)){let e=-45/(Math.PI*t**6)*(t-u)**2/u;i.push([e*n,e*c,e*l])}}let a=0;for(let e of i)a+=(e[0]**2+e[1]**2+e[2]**2)/(r*r);return{rho0:r,denom:a}}var m=`
struct G {
  dims: vec3u, steps: u32,
  cell: f32, dt: f32, gravity: f32, volGain: f32,
  box: vec3f, pad1: f32,
}
@group(0) @binding(0) var<uniform> g: G;
fn inside(c: vec3i) -> bool { return all(c >= vec3i(0)) && all(c < vec3i(g.dims)); }
const AX = array<vec3i, 3>(vec3i(1, 0, 0), vec3i(0, 1, 0), vec3i(0, 0, 1));
// MAC velocity: texel t, component c = the face between nodes t - e_c and t, at (t - e_c/2)·cell.
// The velocity texture has dims + 1 texels per axis. Faces at t[c] = 0 or dims[c] are walls (0).
fn faceInterior(t: vec3i, c: i32) -> bool {
  let n = vec3i(g.dims);
  for (var a = 0; a < 3; a++) {
    if (a == c) { if (t[a] < 1 || t[a] > n[a] - 1) { return false; } }
    else if (t[a] < 0 || t[a] > n[a] - 1) { return false; }
  }
  return true;
}
fn lin(c: vec3i) -> u32 { return u32(c.x) + g.dims.x * (u32(c.y) + g.dims.y * u32(c.z)); }
const NB = array<vec3i, 6>(vec3i(1, 0, 0), vec3i(-1, 0, 0), vec3i(0, 1, 0), vec3i(0, -1, 0), vec3i(0, 0, 1), vec3i(0, 0, -1));`,h={velIn:`texture_3d<f32>`,phiIn:`texture_3d<f32>`,samp:`sampler`,velOut:`texture_storage_3d<rgba16float, write>`,phiOut:`texture_storage_3d<rgba16float, write>`,densOut:`texture_storage_3d<rgba16float, write>`,div:`array<f32>`,pIn:`array<f32>`,pOut:`array<f32>`,vol:`array<atomic<u32>>`,volR:`array<u32>`},g=(e,t)=>{let n=h[e],r=n.startsWith(`array`)?`var<storage, read_write>`:`var`;return`@group(0) @binding(${t+1}) ${r} ${e}: ${n};`};function _(e){return`${m}
${e.bindings.map(g).join(`
`)}
${e.head??``}
@compute @workgroup_size(${e.wg.join(`, `)})
fn main(@builtin(global_invocation_id) gid: vec3u) {
${e.body}
}`}var v=`
  if (any(gid >= g.dims)) { return; }
  let c = vec3i(gid);`,y=`
  let V = vec3i(g.dims) + 1;
  let t = vec3i(gid);
  if (any(t >= V)) { return; }`,b=`
fn phiN(c: vec3i) -> f32 { return textureLoad(phiIn, clamp(c, vec3i(0), vec3i(g.dims) - 1), 0).r; }
fn phiF(t: vec3i, c: i32) -> f32 { return min(phiN(t), phiN(t - AX[c])); }`,x={volFix:{bindings:[`vol`],wg:[1,1,1],body:`
  let count = atomicLoad(&vol[0]);
  let surf = atomicLoad(&vol[1]);
  var goal = atomicLoad(&vol[2]);
  if (goal == 0u) { goal = count; atomicStore(&vol[2], goal); }
  var corr = 0.0;
  if (surf > 0u && goal > 0u) {
    corr = g.volGain * clamp(g.cell * (f32(count) - f32(goal)) / f32(surf), -0.1 * g.cell, 0.1 * g.cell);
  }
  atomicStore(&vol[3], bitcast<u32>(corr));
  atomicStore(&vol[0], 0u);
  atomicStore(&vol[1], 0u);`},advect:{bindings:[`velIn`,`phiIn`,`samp`,`volR`,`velOut`,`phiOut`],wg:[4,4,4],head:b+`
fn comp(c: i32, x: vec3f) -> f32 {
  let f = x / g.cell + 0.5 * vec3f(AX[c]);
  return textureSampleLevel(velIn, samp, (f + 0.5) / vec3f(vec3i(g.dims) + 1), 0.0)[c];
}
fn velAt(x: vec3f) -> vec3f { return vec3f(comp(0, x), comp(1, x), comp(2, x)); }`,body:`${y}
  var out = vec3f(0.0);
  for (var c = 0; c < 3; c++) {
    if (!faceInterior(t, c)) { continue; }
    let xf = (vec3f(t) - 0.5 * vec3f(AX[c])) * g.cell;
    let x0 = clamp(xf - g.dt * velAt(xf), vec3f(0.0), g.box);
    var u = comp(c, x0);
    if (c == 1 && phiF(t, c) < g.cell) { u += g.gravity * g.dt; }
    out[c] = u;
  }
  textureStore(velOut, t, vec4f(out, 0.0));
  if (any(t >= vec3i(g.dims))) { return; }
  let x = vec3f(t) * g.cell;
  let x0 = clamp(x - g.dt * velAt(x), vec3f(0.0), g.box);
  let phi = textureSampleLevel(phiIn, samp, (x0 / g.cell + 0.5) / vec3f(g.dims), 0.0).r + bitcast<f32>(volR[3]);
  textureStore(phiOut, t, vec4f(phi, 0.0, 0.0, 0.0));`},divergence:{bindings:[`velIn`,`phiIn`,`div`],wg:[4,4,4],body:`${v}
  if (textureLoad(phiIn, c, 0).r >= 0.0) { div[lin(c)] = 0.0; return; }
  let u = textureLoad(velIn, c, 0).xyz;
  let ux = textureLoad(velIn, c + AX[0], 0).x;
  let uy = textureLoad(velIn, c + AX[1], 0).y;
  let uz = textureLoad(velIn, c + AX[2], 0).z;
  div[lin(c)] = ((ux - u.x) + (uy - u.y) + (uz - u.z)) / g.cell;`},sor:{bindings:[`phiIn`,`div`,`pIn`],wg:[4,4,4],head:`override parity: u32 = 0u;
override omega: f32 = 1.8;`,body:`
  // only this colour's nodes are launched: x = 2·gid.x + offset
  let x = 2u * gid.x + ((gid.y + gid.z + parity) & 1u);
  if (x >= g.dims.x || gid.y >= g.dims.y || gid.z >= g.dims.z) { return; }
  let c = vec3i(i32(x), i32(gid.y), i32(gid.z));
  let i = lin(c);
  if (textureLoad(phiIn, c, 0).r >= 0.0) { pIn[i] = 0.0; return; }
  var s = 0.0; var m = 0.0;
  for (var k = 0; k < 6; k++) {
    let n = c + NB[k];
    if (!inside(n)) { continue; }
    m += 1.0;
    s += select(pIn[lin(n)], 0.0, textureLoad(phiIn, n, 0).r >= 0.0);
  }
  pIn[i] = mix(pIn[i], (s - g.cell * g.cell * div[i]) / m, omega);`},project:{bindings:[`velIn`,`phiIn`,`pIn`,`velOut`],wg:[4,4,4],head:b,body:`${y}
  var v = textureLoad(velIn, t, 0).xyz;
  for (var c = 0; c < 3; c++) {
    if (!faceInterior(t, c)) { v[c] = 0.0; continue; }
    if (phiF(t, c) < 0.0) { v[c] -= (pIn[lin(t)] - pIn[lin(t - AX[c])]) / g.cell; }
  }
  textureStore(velOut, t, vec4f(v, 0.0));`},extrapolate:{bindings:[`velIn`,`phiIn`,`velOut`],wg:[4,4,4],head:b,body:`${y}
  var v = textureLoad(velIn, t, 0).xyz;
  for (var c = 0; c < 3; c++) {
    if (!faceInterior(t, c)) { continue; }
    let phi = phiF(t, c);
    if (phi < 0.0) { continue; }
    if (phi > 4.0 * g.cell) { v[c] = 0.0; continue; }
    var s = 0.0; var n = 0.0;
    for (var k = 0; k < 6; k++) {
      let q = t + NB[k];
      if (!faceInterior(q, c)) { continue; }
      if (phiF(q, c) < phi) { s += textureLoad(velIn, q, 0)[c]; n += 1.0; }
    }
    if (n > 0.0) { v[c] = s / n; }
  }
  textureStore(velOut, t, vec4f(v, 0.0));`},redist:{bindings:[`phiIn`,`phiOut`],wg:[4,4,4],body:`${v}
  let phi = textureLoad(phiIn, c, 0).r;
  let inW = phi < 0.0;
  var m = array<f32, 3>(1e9, 1e9, 1e9);
  for (var k = 0; k < 6; k++) {
    let n = c + NB[k];
    if (!inside(n)) { continue; }
    let q = textureLoad(phiIn, n, 0).r;
    if ((q < 0.0) != inW) { textureStore(phiOut, c, vec4f(phi, 0.0, 0.0, 0.0)); return; }
    m[k / 2] = min(m[k / 2], abs(q));
  }
  // sort a <= b <= c
  var a = min(m[0], min(m[1], m[2])); var cc = max(m[0], max(m[1], m[2]));
  var b = m[0] + m[1] + m[2] - a - cc;
  let h = g.cell;
  var d = a + h;
  if (d > b) { d = 0.5 * (a + b + sqrt(max(2.0 * h * h - (a - b) * (a - b), 0.0))); }
  if (d > cc && cc < 1e8) {
    let s = a + b + cc;
    d = (s + sqrt(max(s * s - 3.0 * (a * a + b * b + cc * cc - h * h), 0.0))) / 3.0;
  }
  d = min(d, 6.0 * h);
  textureStore(phiOut, c, vec4f(select(d, -d, inW), 0.0, 0.0, 0.0));`},commit:{bindings:[`phiIn`,`phiOut`,`densOut`,`vol`],wg:[4,4,4],body:`${v}
  let phi = textureLoad(phiIn, c, 0).r;
  textureStore(phiOut, c, vec4f(phi, 0.0, 0.0, 0.0));
  textureStore(densOut, c, vec4f(clamp(0.5 - phi / (4.0 * g.cell), 0.0, 1.0), 0.0, 0.0, 0.0));
  if (phi < 0.0) { atomicAdd(&vol[0], 1u); }
  if (abs(phi) < g.cell) { atomicAdd(&vol[1], 1u); }`}},S=class{device;box;block;substeps=2;jacobi=10;omega;volGain=1;redist=2;dims;cell;vdims;uni;vol;velA;velB;phiA;phiB;pA;div;pipes={};bgs={};constructor(e,t,n,r,i=1.8){this.device=e,this.box=t,this.block=n;let a=e;this.omega=i,this.dims=r.dims,this.cell=r.voxel;let o=this.dims[0]*this.dims[1]*this.dims[2],s=[this.dims[0]+1,this.dims[1]+1,this.dims[2]+1];this.vdims=s;let c=(e,t=this.dims)=>a.createTexture({label:e,dimension:`3d`,size:t,format:`rgba16float`,usage:GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST|GPUTextureUsage.COPY_SRC});this.velA=c(`gridVelA`,s),this.velB=c(`gridVelB`,s),this.phiA=c(`gridPhiA`),this.phiB=c(`gridPhiB`);let l=(e,t,n=0)=>a.createBuffer({label:e,size:t,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST|n});this.pA=l(`gridPA`,o*4,GPUBufferUsage.COPY_SRC),this.div=l(`gridDiv`,o*4),this.vol=l(`gridVol`,16,GPUBufferUsage.COPY_SRC),this.uni=a.createBuffer({label:`grid`,size:48,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});for(let[e,t]of Object.entries(x)){let n=a.createShaderModule({label:`grid.`+e,code:_(t)});if(e===`sor`)for(let e of[0,1])this.pipes[`sor`+e]=a.createComputePipeline({label:`grid.sor`+e,layout:`auto`,compute:{module:n,entryPoint:`main`,constants:{parity:e,omega:this.omega}}});else this.pipes[e]=a.createComputePipeline({label:`grid.`+e,layout:`auto`,compute:{module:n,entryPoint:`main`}})}let u=a.createSampler({magFilter:`linear`,minFilter:`linear`,addressModeU:`clamp-to-edge`,addressModeV:`clamp-to-edge`,addressModeW:`clamp-to-edge`}),d=e=>e.createView(),f=e=>({buffer:e}),p=(e,t,n)=>{let r=x[t.startsWith(`sor`)?`sor`:t];this.bgs[e]=a.createBindGroup({label:`grid.`+e,layout:this.pipes[t].getBindGroupLayout(0),entries:[{binding:0,resource:f(this.uni)},...r.bindings.map((e,t)=>({binding:t+1,resource:n[e]}))]})};p(`volFix`,`volFix`,{vol:f(this.vol)}),p(`advect`,`advect`,{velIn:d(this.velA),phiIn:d(this.phiA),samp:u,volR:f(this.vol),velOut:d(this.velB),phiOut:d(this.phiB)}),p(`divergence`,`divergence`,{velIn:d(this.velB),phiIn:d(this.phiB),div:f(this.div)}),p(`sor0`,`sor0`,{phiIn:d(this.phiB),div:f(this.div),pIn:f(this.pA)}),p(`sor1`,`sor1`,{phiIn:d(this.phiB),div:f(this.div),pIn:f(this.pA)}),p(`project`,`project`,{velIn:d(this.velB),phiIn:d(this.phiB),pIn:f(this.pA),velOut:d(this.velA)}),p(`extrapAB`,`extrapolate`,{velIn:d(this.velA),phiIn:d(this.phiB),velOut:d(this.velB)}),p(`extrapBA`,`extrapolate`,{velIn:d(this.velB),phiIn:d(this.phiB),velOut:d(this.velA)}),p(`redistBA`,`redist`,{phiIn:d(this.phiB),phiOut:d(this.phiA)}),p(`redistAB`,`redist`,{phiIn:d(this.phiA),phiOut:d(this.phiB)}),p(`commit`,`commit`,{phiIn:d(this.phiB),phiOut:d(this.phiA),densOut:d(r.tex),vol:f(this.vol)}),this.reset()}reset(){let[e,t,n]=this.dims,r=this.cell,[i,a,o]=this.block,s=new Uint16Array(e*t*n*4),c=e=>C(e);for(let l=0;l<n;l++)for(let n=0;n<t;n++)for(let u=0;u<e;u++){let d=[u*r,n*r,l*r],f=[d[0]-i,d[1]-a,d[2]-o],p=Math.hypot(Math.max(f[0],0),Math.max(f[1],0),Math.max(f[2],0)),m=Math.min(Math.max(f[0],f[1],f[2]),0);s[(u+e*(n+t*l))*4]=c(p+m)}let l=this.device.queue,u={bytesPerRow:e*8,rowsPerImage:t};l.writeTexture({texture:this.phiA},s,u,this.dims);let[d,f,p]=this.vdims;l.writeTexture({texture:this.velA},new Uint16Array(d*f*p*4),{bytesPerRow:d*8,rowsPerImage:f},this.vdims),l.writeBuffer(this.pA,0,new Float32Array(e*t*n)),l.writeBuffer(this.vol,0,new Uint32Array(4))}writeParams(e,t){let n=new ArrayBuffer(48),r=new Uint32Array(n),i=new Float32Array(n);r.set(this.dims,0),r[3]=this.substeps,i[4]=this.cell,i[5]=e/this.substeps,i[6]=t,i[7]=this.volGain,i.set(this.box,8),this.device.queue.writeBuffer(this.uni,0,n)}schedule(){let e=[];for(let t=0;t<this.substeps;t++){e.push([`volFix`,`volFix`,`volFix`],[`advect`,`advect`,`advect`],[`divergence`,`divergence`,`divergence`]);for(let t=0;t<this.jacobi;t++)e.push([`pressure`,`sor0`,`sor0`],[`pressure`,`sor1`,`sor1`]);e.push([`project`,`project`,`project`],[`extrapolate`,`extrapAB`,`extrapolate`],[`extrapolate`,`extrapBA`,`extrapolate`]);for(let t=0;t<this.redist;t++)e.push([`redist`,`redistBA`,`redist`],[`redist`,`redistAB`,`redist`]);e.push([`commit`,`commit`,`commit`])}return e}dispatch(e,t,n){e.setPipeline(this.pipes[n]),e.setBindGroup(0,this.bgs[t]),n===`volFix`?e.dispatchWorkgroups(1):n.startsWith(`sor`)?e.dispatchWorkgroups(Math.ceil(this.dims[0]/8),Math.ceil(this.dims[1]/4),Math.ceil(this.dims[2]/4)):e.dispatchWorkgroups(Math.ceil(this.vdims[0]/4),Math.ceil(this.vdims[1]/4),Math.ceil(this.vdims[2]/4))}encode(e){for(let[,t,n]of this.schedule())this.dispatch(e,t,n)}encodeProfiled(e,t){for(let[n,r,i]of this.schedule()){let a=e.beginComputePass({timestampWrites:t.slot(`grid.`+n)});this.dispatch(a,r,i),a.end()}}async volume(){let e=this.device,t=e.createBuffer({size:16,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ}),n=e.createCommandEncoder();n.copyBufferToBuffer(this.vol,0,t,0,16),e.queue.submit([n.finish()]),await t.mapAsync(GPUMapMode.READ);let r=new Uint32Array(t.getMappedRange().slice(0));return t.destroy(),{count:r[0],target:r[2]}}};function C(e){let t=new Float32Array([e]),n=new Uint32Array(t.buffer)[0],r=n>>>16&32768,i=(n>>>23&255)-112,a=n&8388607;return i<=0?r:i>=31?r|31743:r|i<<10|a>>>13}var w=`
struct M {
  dims: vec3u, n: u32,
  dx: f32, dt: f32, gravity: f32, stiff: f32,
  visc: f32, rho0: f32, gamma: f32, volMin: f32,
  mouse: vec3f, mouseR: f32,
  mouseVel: vec3f, mouseS: f32,
  box: vec3f, wall: f32,
  gravityXZ: vec4f, // horizontal gravity (grid units): tilting the tank
}
@group(0) @binding(0) var<uniform> m: M;
const PAD = 2.0;
const FIXED = 10000;
fn cellIdx(c: vec3i) -> u32 { return u32(c.x) + m.dims.x * (u32(c.y) + m.dims.y * u32(c.z)); }
fn toGrid(x: vec3f) -> vec3f { return x / m.dx + PAD; }
// quadratic B-spline weights for the 3 cells around x (base = floor(x) - 1)
struct W { base: vec3i, w: array<vec3f, 3> }
fn weights(x: vec3f) -> W {
  let ci = floor(x);
  let d = x - ci - 0.5;
  var r: W;
  r.base = vec3i(ci) - 1;
  r.w[0] = 0.5 * (0.5 - d) * (0.5 - d);
  r.w[1] = 0.75 - d * d;
  r.w[2] = 0.5 * (0.5 + d) * (0.5 + d);
  return r;
}
fn enc(x: f32) -> i32 { return i32(round(x * FIXED)); }
// cells beyond a wall hold only the mass the wall-side particles spread there; for density, read
// the mirror image across the wall instead, so the wall is not a free surface
fn mirror(c: vec3i) -> vec3i {
  let hi = m.box / m.dx + PAD;
  var r = c;
  for (var a = 0; a < 3; a++) {
    let ctr = f32(c[a]) + 0.5;
    if (ctr < PAD) { r[a] = i32(floor(2.0 * PAD - ctr)); }
    else if (ctr > hi[a]) { r[a] = i32(floor(2.0 * hi[a] - ctr)); }
  }
  return r;
}`,T={pos:`array<vec4f>`,vel:`array<vec4f>`,aff:`array<vec4f>`,grid:`array<atomic<i32>>`,gridV:`array<vec4f>`};function ee(e){return`${w}
${e.bindings.map((e,t)=>`@group(0) @binding(${t+1}) var<storage, read_write> ${e}: ${T[e]};`).join(`
`)}
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3u) {
${e.body}
}`}var E=`
  let i = gid.x;
  if (i >= m.n) { return; }
  let x = toGrid(pos[i].xyz);
  let C = mat3x3f(aff[3u * i].xyz, aff[3u * i + 1u].xyz, aff[3u * i + 2u].xyz);
  let W3 = weights(x);`,D={p2g1:{bindings:[`pos`,`vel`,`aff`,`grid`],over:`p`,body:`${E}
  let v = vel[i].xyz / m.dx;
  for (var a = 0; a < 3; a++) { for (var b = 0; b < 3; b++) { for (var c = 0; c < 3; c++) {
    let w = W3.w[a].x * W3.w[b].y * W3.w[c].z;
    let cell = W3.base + vec3i(a, b, c);
    let dist = vec3f(cell) + 0.5 - x;
    let mom = w * (v + C * dist);
    let k = 4u * cellIdx(cell);
    atomicAdd(&grid[k], enc(w));
    atomicAdd(&grid[k + 1u], enc(mom.x));
    atomicAdd(&grid[k + 2u], enc(mom.y));
    atomicAdd(&grid[k + 3u], enc(mom.z));
  }}}`},p2g2:{bindings:[`pos`,`aff`,`grid`],over:`p`,body:`${E}
  var rho = 0.0;
  for (var a = 0; a < 3; a++) { for (var b = 0; b < 3; b++) { for (var c = 0; c < 3; c++) {
    let w = W3.w[a].x * W3.w[b].y * W3.w[c].z;
    rho += w * f32(atomicLoad(&grid[4u * cellIdx(mirror(W3.base + vec3i(a, b, c)))])) / FIXED;
  }}}
  aff[3u * i].w = rho / m.rho0;
  let p = max(m.stiff * (pow(rho / m.rho0, m.gamma) - 1.0), 0.0);
  let stress = mat3x3f(-p, 0.0, 0.0, 0.0, -p, 0.0, 0.0, 0.0, -p) + m.visc * (C + transpose(C));
  let term = (-4.0 * m.dt / max(rho, m.volMin * m.rho0)) * stress;
  for (var a = 0; a < 3; a++) { for (var b = 0; b < 3; b++) { for (var c = 0; c < 3; c++) {
    let w = W3.w[a].x * W3.w[b].y * W3.w[c].z;
    let cell = W3.base + vec3i(a, b, c);
    let mom = w * (term * (vec3f(cell) + 0.5 - x));
    let k = 4u * cellIdx(cell);
    atomicAdd(&grid[k + 1u], enc(mom.x));
    atomicAdd(&grid[k + 2u], enc(mom.y));
    atomicAdd(&grid[k + 3u], enc(mom.z));
  }}}`},grid:{bindings:[`grid`,`gridV`],over:`c`,body:`
  let i = gid.x;
  let nc = m.dims.x * m.dims.y * m.dims.z;
  if (i >= nc) { return; }
  let k = 4u * i;
  let mass = f32(atomicExchange(&grid[k], 0)) / FIXED;
  let mom = vec3f(f32(atomicExchange(&grid[k + 1u], 0)), f32(atomicExchange(&grid[k + 2u], 0)), f32(atomicExchange(&grid[k + 3u], 0))) / FIXED;
  if (mass <= 0.0) { gridV[i] = vec4f(0.0); return; }
  var v = mom / mass;
  v += vec3f(m.gravityXZ.x, m.gravity, m.gravityXZ.y) * m.dt;
  let c = vec3i(i32(i % m.dims.x), i32((i / m.dims.x) % m.dims.y), i32(i / (m.dims.x * m.dims.y)));
  if (m.mouseS > 0.0) {
    let wx = (vec3f(c) + 0.5 - PAD) * m.dx;
    let d = distance(wx, m.mouse);
    if (d < m.mouseR) { let s = 1.0 - d / m.mouseR; v = mix(v, m.mouseVel / m.dx, clamp(s * s * m.mouseS, 0.0, 1.0)); }
  }
  // walls of the tank [0, box]: cells whose centre lies outside (or within half a cell) keep no
  // velocity into the wall
  let lo = vec3f(c) + 0.5 - PAD;
  let hi = m.box / m.dx;
  let b = m.wall;
  if (lo.x < b && v.x < 0.0) { v.x = 0.0; }
  if (lo.y < b && v.y < 0.0) { v.y = 0.0; }
  if (lo.z < b && v.z < 0.0) { v.z = 0.0; }
  if (lo.x > hi.x - b && v.x > 0.0) { v.x = 0.0; }
  if (lo.y > hi.y - b && v.y > 0.0) { v.y = 0.0; }
  if (lo.z > hi.z - b && v.z > 0.0) { v.z = 0.0; }
  gridV[i] = vec4f(v, mass);`},g2p:{bindings:[`pos`,`vel`,`aff`,`gridV`],over:`p`,body:`${E}
  var v = vec3f(0.0);
  var B = mat3x3f(vec3f(0.0), vec3f(0.0), vec3f(0.0));
  for (var a = 0; a < 3; a++) { for (var b = 0; b < 3; b++) { for (var c = 0; c < 3; c++) {
    let w = W3.w[a].x * W3.w[b].y * W3.w[c].z;
    let cell = W3.base + vec3i(a, b, c);
    let dist = vec3f(cell) + 0.5 - x;
    let gv = gridV[cellIdx(cell)].xyz;
    v += w * gv;
    B += mat3x3f(gv * (w * dist.x), gv * (w * dist.y), gv * (w * dist.z));
  }}}
  let Cn = 4.0 * B;
  // particle walls: soften velocity so that the position predicted pdt seconds ahead stays inside
  // (nialltl's predictive boundary); the clamp is only the last resort
  let lo = vec3f(PAD + 0.01);
  let hi = m.box / m.dx + PAD - 0.01;
  let pdt = 3.0 * m.dt;
  let xp = x + v * pdt;
  v += (max(lo - xp, vec3f(0.0)) - max(xp - hi, vec3f(0.0))) / pdt;
  let xn = clamp(x + v * m.dt, lo, hi);
  let rho = aff[3u * i].w;
  aff[3u * i] = vec4f(Cn[0], rho);
  aff[3u * i + 1u] = vec4f(Cn[1], 0.0);
  aff[3u * i + 2u] = vec4f(Cn[2], 0.0);
  pos[i] = vec4f((xn - PAD) * m.dx, rho);
  vel[i] = vec4f(v * m.dx, 0.0);`}},te=class{device;sim;substeps=4;stiffness=5e4;gamma=4;viscosity=30;volMin=.5;wall=.5;dx;dims;rho0;uni;aff;grid;gridV;pipes={};data=new ArrayBuffer(112);constructor(e,t,n=2){this.device=e,this.sim=t;let r=e;this.dx=n*t.d,this.rho0=n**3,this.dims=t.box.map(e=>Math.ceil(e/this.dx)+4);let i=this.dims[0]*this.dims[1]*this.dims[2],a=(e,t)=>r.createBuffer({label:e,size:t,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC});this.aff=a(`mpmC`,t.n*48),t.posSorted=!1,this.grid=a(`mpmGrid`,i*16),this.gridV=a(`mpmGridV`,i*16),this.uni=r.createBuffer({label:`mpm`,size:112,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});let o={pos:t.buffers.pos,vel:t.buffers.vel,aff:this.aff,grid:this.grid,gridV:this.gridV};for(let[e,n]of Object.entries(D)){let a=r.createShaderModule({label:`mpm.`+e,code:ee(n)}),s=r.createComputePipeline({label:`mpm.`+e,layout:`auto`,compute:{module:a,entryPoint:`main`}}),c=r.createBindGroup({label:`mpm.`+e,layout:s.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:this.uni}},...n.bindings.map((e,t)=>({binding:t+1,resource:{buffer:o[e]}}))]});this.pipes[e]={p:s,bg:c,groups:Math.ceil((n.over===`p`?t.n:i)/64)}}this.reset()}reset(){this.sim.reset();let e=new Float32Array(this.sim.n*12);for(let t=0;t<this.sim.n;t++)e[12*t+3]=1;this.device.queue.writeBuffer(this.aff,0,e)}writeParams(e,t,n,r){let i=new Uint32Array(this.data),a=new Float32Array(this.data);i.set(this.dims,0),i[3]=this.sim.n,a[4]=this.dx,a[5]=r/this.substeps,a[6]=this.sim.gravity[1]/this.dx,a[7]=this.stiffness,a[8]=this.viscosity,a[9]=this.rho0,a[10]=this.gamma,a[11]=this.volMin,a.set(e,12),a[15]=.25,a.set(t,16),a[19]=n,a.set(this.sim.box,20),a[23]=this.wall,a[24]=this.sim.gravity[0]/this.dx,a[25]=this.sim.gravity[2]/this.dx,this.device.queue.writeBuffer(this.uni,0,this.data)}schedule(){let e=[];for(let t=0;t<this.substeps;t++)e.push(`p2g1`,`p2g2`,`grid`,`g2p`);return e}dispatch(e,t){let n=this.pipes[t];e.setPipeline(n.p),e.setBindGroup(0,n.bg),e.dispatchWorkgroups(n.groups)}encode(e){for(let t of this.schedule())this.dispatch(e,t)}encodeProfiled(e,t){for(let n of this.schedule()){let r=e.beginComputePass({timestampWrites:t.slot(`mpm.`+n)});this.dispatch(r,n),r.end()}}},O=`
struct A {
  dims: vec3u, n: u32,
  dx: f32, dt: f32, gravity: f32, flip: f32,
  box: vec3f, ppc: f32,
  densGain: f32, gravityX: f32, gravityZ: f32, pad2: f32, // horizontal gravity: tilting the tank
  mouse: vec3f, mouseR: f32,
  mouseVel: vec3f, mouseS: f32,
}
@group(0) @binding(0) var<uniform> g: A;
const FIXED = 100000;
const AX = array<vec3i, 3>(vec3i(1, 0, 0), vec3i(0, 1, 0), vec3i(0, 0, 1));
const NB = array<vec3i, 6>(vec3i(1, 0, 0), vec3i(-1, 0, 0), vec3i(0, 1, 0), vec3i(0, -1, 0), vec3i(0, 0, 1), vec3i(0, 0, -1));
fn V() -> vec3i { return vec3i(g.dims) + 1; }
fn inCells(c: vec3i) -> bool { return all(c >= vec3i(0)) && all(c < vec3i(g.dims)); }
fn inFaces(t: vec3i) -> bool { return all(t >= vec3i(0)) && all(t < V()); }
fn cellIdx(c: vec3i) -> u32 { return u32(c.x) + g.dims.x * (u32(c.y) + g.dims.y * u32(c.z)); }
fn faceIdx(t: vec3i) -> u32 { let v = vec3u(V()); return u32(t.x) + v.x * (u32(t.y) + v.y * u32(t.z)); }
fn faceInterior(t: vec3i, c: i32) -> bool {
  let n = vec3i(g.dims);
  for (var a = 0; a < 3; a++) {
    if (a == c) { if (t[a] < 1 || t[a] > n[a] - 1) { return false; } }
    else if (t[a] < 0 || t[a] > n[a] - 1) { return false; }
  }
  return true;
}
fn facePos(t: vec3i, c: i32) -> vec3f { return (vec3f(t) + 0.5 - 0.5 * vec3f(AX[c])) * g.dx; }
// trilinear stencil of component c's faces around world position x
fn faceCoord(x: vec3f, c: i32) -> vec3f { return x / g.dx - 0.5 + 0.5 * vec3f(AX[c]); }
fn enc(x: f32) -> i32 { return i32(round(x * FIXED)); }`,ne={pos:`array<vec4f>`,vel:`array<vec4f>`,aff:`array<vec4f>`,acc:`array<atomic<i32>>`,cnt:`array<atomic<u32>>`,liq:`array<u32>`,dens:`array<atomic<i32>>`,uF:`array<vec4f>`,uT:`array<vec4f>`,uOld:`array<vec4f>`,div:`array<f32>`,p:`array<f32>`};function re(e){return`${O}
${e.bindings.map((e,t)=>`@group(0) @binding(${t+1}) var<storage, read_write> ${e}: ${ne[e]};`).join(`
`)}
${e.head??``}
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid3: vec3u) {
  let gid = gid3.x;
${e.body}
}`}var k=`
  let nc = g.dims.x * g.dims.y * g.dims.z;
  if (gid >= nc) { return; }
  let c = vec3i(i32(gid % g.dims.x), i32((gid / g.dims.x) % g.dims.y), i32(gid / (g.dims.x * g.dims.y)));`,A=`
  let v = vec3u(V());
  if (gid >= v.x * v.y * v.z) { return; }
  let t = vec3i(i32(gid % v.x), i32((gid / v.x) % v.y), i32(gid / (v.x * v.y)));`,j=`
fn isLiq(c: vec3i) -> bool { return inCells(c) && liq[cellIdx(c)] > 0u; }
// a face is "fluid" if a liquid cell touches it
fn faceFluid(t: vec3i, c: i32) -> bool { return faceInterior(t, c) && (isLiq(t) || isLiq(t - AX[c])); }`,M={p2g:{bindings:[`pos`,`vel`,`aff`,`acc`,`cnt`,`dens`],over:`p`,body:`
  let i = gid;
  if (i >= g.n) { return; }
  let x = pos[i].xyz;
  let v = vel[i].xyz;
  let ci = vec3i(floor(x / g.dx));
  if (inCells(ci)) { atomicAdd(&cnt[cellIdx(ci)], 1u); }
  // smooth density: trilinear weights to cell centres
  let fc = x / g.dx - 0.5;
  let cb = vec3i(floor(fc)); let cf = fc - vec3f(cb);
  for (var o = 0; o < 8; o++) {
    let off = vec3i(o & 1, (o >> 1) & 1, (o >> 2) & 1);
    let cc = cb + off;
    if (!inCells(cc)) { continue; }
    let wv = select(1.0 - cf, cf, vec3<bool>(off == vec3i(1)));
    atomicAdd(&dens[cellIdx(cc)], enc(wv.x * wv.y * wv.z));
  }
  for (var c = 0; c < 3; c++) {
    let a = aff[3u * i + u32(c)].xyz;
    let f = faceCoord(x, c);
    let base = vec3i(floor(f));
    let fr = f - vec3f(base);
    for (var o = 0; o < 8; o++) {
      let off = vec3i(o & 1, (o >> 1) & 1, (o >> 2) & 1);
      let t = base + off;
      if (!inFaces(t)) { continue; }
      let wv = select(1.0 - fr, fr, vec3<bool>(off == vec3i(1)));
      let w = wv.x * wv.y * wv.z;
      if (w <= 0.0) { continue; }
      let k = 6u * faceIdx(t) + 2u * u32(c);
      atomicAdd(&acc[k], enc(w));
      atomicAdd(&acc[k + 1u], enc(w * (v[c] + dot(a, facePos(t, c) - x))));
    }
  }`},grid:{bindings:[`acc`,`uF`,`uOld`],over:`f`,body:`${A}
  let fi = faceIdx(t);
  var u = vec3f(0.0); var mask = 0u;
  for (var c = 0; c < 3; c++) {
    let k = 6u * fi + 2u * u32(c);
    let w = f32(atomicExchange(&acc[k], 0)) / FIXED;
    let m = f32(atomicExchange(&acc[k + 1u], 0)) / FIXED;
    if (w > 1e-4 && faceInterior(t, c)) { u[c] = m / w; mask |= 1u << u32(c); }
  }
  uOld[fi] = vec4f(u, f32(mask));
  let gv = vec3f(g.gravityX, g.gravity, g.gravityZ);
  for (var c = 0; c < 3; c++) { if ((mask & (1u << u32(c))) != 0u) { u[c] += gv[c] * g.dt; } }
  if (g.mouseS > 0.0) {
    for (var c = 0; c < 3; c++) {
      if ((mask & (1u << u32(c))) == 0u) { continue; }
      let d = distance(facePos(t, c), g.mouse);
      if (d < g.mouseR) { let s = 1.0 - d / g.mouseR; u[c] = mix(u[c], g.mouseVel[c], clamp(s * s * g.mouseS, 0.0, 1.0)); }
    }
  }
  uF[fi] = vec4f(u, f32(mask));`},divergence:{bindings:[`cnt`,`liq`,`uF`,`div`,`dens`],over:`c`,head:`fn surfaceCell(c: vec3i) -> bool { for (var k = 0; k < 6; k++) { let n = c + NB[k]; if (inCells(n) && atomicLoad(&cnt[cellIdx(n)]) == 0u && liq[cellIdx(n)] == 0u) { return true; } } return false; }`,body:`${k}
  let i = cellIdx(c);
  let k = atomicExchange(&cnt[i], 0u);
  let rho = f32(atomicExchange(&dens[i], 0)) / FIXED / g.ppc;
  liq[i] = k;
  if (k == 0u) { div[i] = 0.0; return; }
  // two-sided inside the water, push-only next to air (sparse surface cells are not an error)
  var e = rho - 1.0;
  if (surfaceCell(c)) { e = max(e, 0.0); }
  let corr = g.densGain * e / g.dt;
  let ux = uF[faceIdx(c + AX[0])].x - uF[faceIdx(c)].x;
  let uy = uF[faceIdx(c + AX[1])].y - uF[faceIdx(c)].y;
  let uz = uF[faceIdx(c + AX[2])].z - uF[faceIdx(c)].z;
  div[i] = (ux + uy + uz) / g.dx - corr;`},sor:{bindings:[`liq`,`div`,`p`],over:`half`,head:j+`
override parity: u32 = 0u;
override omega: f32 = 1.8;`,body:`
  let hx = (g.dims.x + 1u) / 2u;
  let yz = gid / hx;
  let y = yz % g.dims.y; let z = yz / g.dims.y;
  if (z >= g.dims.z) { return; }
  let x = 2u * (gid % hx) + ((y + z + parity) & 1u);
  if (x >= g.dims.x) { return; }
  let c = vec3i(i32(x), i32(y), i32(z));
  let i = cellIdx(c);
  if (liq[i] == 0u) { p[i] = 0.0; return; }
  var s = 0.0; var m = 0.0;
  for (var k = 0; k < 6; k++) {
    let n = c + NB[k];
    if (!inCells(n)) { continue; }
    m += 1.0;
    if (liq[cellIdx(n)] > 0u) { s += p[cellIdx(n)]; }
  }
  p[i] = mix(p[i], (s - g.dx * g.dx * div[i]) / m, omega);`},project:{bindings:[`liq`,`p`,`uF`],over:`f`,head:j,body:`${A}
  let fi = faceIdx(t);
  var u = uF[fi].xyz; var mask = 0u;
  for (var c = 0; c < 3; c++) {
    if (!faceInterior(t, c)) { u[c] = 0.0; mask |= 1u << u32(c); continue; }
    if (!faceFluid(t, c)) { continue; }
    let pa = select(0.0, p[cellIdx(t - AX[c])], isLiq(t - AX[c]));
    let pb = select(0.0, p[cellIdx(t)], isLiq(t));
    u[c] -= (pb - pa) / g.dx;
    mask |= 1u << u32(c);
  }
  uF[fi] = vec4f(u, f32(mask));`},extrap:{bindings:[`uF`,`uT`],over:`f`,body:`${A}
  let fi = faceIdx(t);
  var q = uF[fi]; var mask = u32(q.w);
  var u = q.xyz;
  var add = 0u;
  for (var c = 0; c < 3; c++) {
    let bit = 1u << u32(c);
    if ((mask & bit) != 0u) { continue; }
    var s = 0.0; var n = 0.0;
    for (var k = 0; k < 6; k++) {
      let r = t + NB[k];
      if (!inFaces(r)) { continue; }
      let o = uF[faceIdx(r)];
      if ((u32(o.w) & bit) != 0u) { s += o[c]; n += 1.0; }
    }
    if (n > 0.0) { u[c] = s / n; add |= bit; } else { u[c] = 0.0; }
  }
  uT[fi] = vec4f(u, f32(mask | add));`},g2p:{bindings:[`pos`,`vel`,`aff`,`uF`,`uOld`,`liq`],over:`p`,body:`
  let i = gid;
  if (i >= g.n) { return; }
  let x = pos[i].xyz;
  let vp = vel[i].xyz;
  var v = vec3f(0.0); var dv = vec3f(0.0);
  for (var c = 0; c < 3; c++) {
    let f = faceCoord(x, c);
    let base = vec3i(floor(f));
    let fr = f - vec3f(base);
    var s = 0.0; var a = vec3f(0.0); var ds = 0.0; var dw = 0.0;
    for (var o = 0; o < 8; o++) {
      let off = vec3i(o & 1, (o >> 1) & 1, (o >> 2) & 1);
      let t = clamp(base + off, vec3i(0), V() - 1);
      let on = vec3<bool>(off == vec3i(1));
      let wv = select(1.0 - fr, fr, on);
      let dwv = select(vec3f(-1.0), vec3f(1.0), on) / g.dx;
      let w = wv.x * wv.y * wv.z;
      let grad = vec3f(dwv.x * wv.y * wv.z, wv.x * dwv.y * wv.z, wv.x * wv.y * dwv.z);
      let q = uF[faceIdx(t)][c];
      s += w * q;
      a += grad * q;
      let old = uOld[faceIdx(t)];
      if ((u32(old.w) & (1u << u32(c))) != 0u) { ds += w * (q - old[c]); dw += w; }
    }
    v[c] = s;
    dv[c] = select(0.0, ds / dw, dw > 1e-4);
    aff[3u * i + u32(c)] = vec4f(a * (1.0 - g.flip), 0.0);
  }
  v = mix(v, vp + dv, g.flip);
  var xn = x + v * g.dt;
  let lo = vec3f(0.01 * g.dx);
  let hi = g.box - 0.01 * g.dx;
  if (xn.x < lo.x) { xn.x = lo.x; v.x = max(v.x, 0.0); }
  if (xn.y < lo.y) { xn.y = lo.y; v.y = max(v.y, 0.0); }
  if (xn.z < lo.z) { xn.z = lo.z; v.z = max(v.z, 0.0); }
  if (xn.x > hi.x) { xn.x = hi.x; v.x = min(v.x, 0.0); }
  if (xn.y > hi.y) { xn.y = hi.y; v.y = min(v.y, 0.0); }
  if (xn.z > hi.z) { xn.z = hi.z; v.z = min(v.z, 0.0); }
  // density: trilinear particle count at cell centres
  let fc = x / g.dx - 0.5;
  let b = vec3i(floor(fc)); let fr = fc - vec3f(b);
  var rho = 0.0;
  for (var o = 0; o < 8; o++) {
    let off = vec3i(o & 1, (o >> 1) & 1, (o >> 2) & 1);
    let cc = b + off;
    if (!inCells(cc)) { continue; }
    let wv = select(1.0 - fr, fr, vec3<bool>(off == vec3i(1)));
    rho += wv.x * wv.y * wv.z * f32(liq[cellIdx(cc)]);
  }
  pos[i] = vec4f(xn, rho / g.ppc);
  vel[i] = vec4f(v, 0.0);`}},ie=class{device;sim;substeps=2;sweeps=20;flip=0;densGain=.2;dx;dims;omega;uni;aff;pipes={};data=new ArrayBuffer(96);constructor(e,t,n=2,r=1.8){this.device=e,this.sim=t;let i=e;this.omega=r,this.dx=n*t.d,this.dims=t.box.map(e=>Math.ceil(e/this.dx));let[a,o,s]=this.dims,c=a*o*s,l=(a+1)*(o+1)*(s+1),u=(e,t)=>i.createBuffer({label:e,size:t,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC});this.aff=u(`apicAff`,t.n*48),t.posSorted=!1;let d={pos:t.buffers.pos,vel:t.buffers.vel,aff:this.aff,acc:u(`apicAcc`,l*24),cnt:u(`apicCnt`,c*4),dens:u(`apicDens`,c*4),liq:u(`apicLiq`,c*4),uF:u(`apicU`,l*16),uT:u(`apicUT`,l*16),uOld:u(`apicUOld`,l*16),div:u(`apicDiv`,c*4),p:u(`apicP`,c*4)};this.uni=i.createBuffer({label:`apic`,size:96,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});let f={p:t.n,c,f:l,half:Math.ceil(a/2)*o*s},p=(e,t,n,r)=>{let a=M[t],o=i.createShaderModule({label:`apic.`+t,code:re(a)}),s=i.createComputePipeline({label:`apic.`+e,layout:`auto`,compute:{module:o,entryPoint:`main`,constants:n}}),c=i.createBindGroup({label:`apic.`+e,layout:s.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:this.uni}},...a.bindings.map((e,t)=>({binding:t+1,resource:{buffer:d[r?.[e]??e]}}))]});this.pipes[e]={p:s,bg:c,groups:Math.ceil(f[a.over]/64)}};for(let e of[`p2g`,`grid`,`divergence`,`project`,`g2p`])p(e,e);p(`sor0`,`sor`,{parity:0,omega:r}),p(`sor1`,`sor`,{parity:1,omega:r}),p(`extrapA`,`extrap`),p(`extrapB`,`extrap`,void 0,{uF:`uT`,uT:`uF`}),this.reset()}reset(){this.sim.reset(),this.device.queue.writeBuffer(this.aff,0,new Float32Array(this.sim.n*12))}writeParams(e,t,n,r){let i=new Uint32Array(this.data),a=new Float32Array(this.data);i.set(this.dims,0),i[3]=this.sim.n,a[4]=this.dx,a[5]=r/this.substeps,a[6]=this.sim.gravity[1],a[7]=this.flip,a.set(this.sim.box,8),a[11]=(this.dx/this.sim.d)**3,a[12]=this.densGain,a[13]=this.sim.gravity[0],a[14]=this.sim.gravity[2],a.set(e,16),a[19]=.25,a.set(t,20),a[23]=n,this.device.queue.writeBuffer(this.uni,0,this.data)}schedule(){let e=[];for(let t=0;t<this.substeps;t++){e.push([`p2g`,`p2g`],[`grid`,`grid`],[`divergence`,`divergence`]);for(let t=0;t<this.sweeps;t++)e.push([`pressure`,`sor0`],[`pressure`,`sor1`]);e.push([`project`,`project`],[`extrap`,`extrapA`],[`extrap`,`extrapB`],[`g2p`,`g2p`])}return e}dispatch(e,t){let n=this.pipes[t];e.setPipeline(n.p),e.setBindGroup(0,n.bg),e.dispatchWorkgroups(n.groups)}encode(e){for(let[,t]of this.schedule())this.dispatch(e,t)}encodeProfiled(e,t){for(let[n,r]of this.schedule()){let i=e.beginComputePass({timestampWrites:t.slot(`apic.`+n)});this.dispatch(i,r),i.end()}}},N=`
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
  cfEdge: f32, cfEdgeK: f32, _p1: f32, _p2: f32, // cfEdge 1: curvature flow mirrors across slope-relative edges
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
`,ae=`${N}
@group(0) @binding(1) var causticMap: texture_2d<f32>;
@group(0) @binding(2) var linSampler: sampler;
// caustic map: floor and the walls x = 0, z = 0 unfolded around the floor edges (shaders/caustics.ts)
fn causticAt(u: vec2f) -> f32 {
  let h = cam.boxSize.y;
  return textureSampleLevel(causticMap, linSampler, (u + h) / (cam.boxSize.xz + h), 0.0).r;
}
fn checker(p: vec3f) -> vec3f {
  let c = (i32(floor(p.x * 4.0)) + i32(floor(p.z * 4.0))) & 1;
  var col = select(vec3f(0.78, 0.76, 0.70), vec3f(0.36, 0.35, 0.33), c == 1);
  // darker band where the tank stands; caustics (relative irradiance, 1 = unchanged) on the tank floor
  if (all(p.xz > vec2f(0.0)) && all(p.xz < cam.boxSize.xz)) {
    col *= vec3f(0.85, 0.92, 0.98);
    if (cam.caustics > 0.0) {
      col *= mix(1.0, causticAt(p.xz), cam.caustics);
    }
  }
  return col;
}
fn tiles(p: vec3f, n: vec3f) -> vec3f {
  var uv = p.xy;
  if (abs(n.x) > 0.5) { uv = p.zy; }
  let g = abs(fract(uv * 10.0) - 0.5);
  let grout = step(0.46, max(g.x, g.y));
  let shade = 0.85 + 0.15 * abs(n.z);
  return mix(vec3f(0.92, 0.95, 0.96) * shade, vec3f(0.45, 0.5, 0.55), grout);
}
struct SceneOut { @location(0) color: vec4f, @builtin(frag_depth) depth: f32 }
@fragment fn fsScene(in: FsIn) -> SceneOut {
  let px = vec2i(in.pos.xy);
  let dv = normalize(viewPos(px, 1.0));
  var dw = normalize((cam.invView * vec4f(dv, 0.0)).xyz);
  dw = select(dw, vec3f(1e-6), abs(dw) < vec3f(1e-6));
  let ro = cam.eye;
  var t = 1e9;
  var col = env(dw);
  var hit = false;
  if (dw.y < 0.0) {
    let tg = -ro.y / dw.y;
    if (tg > 0.0) { t = tg; hit = true; col = checker(ro + dw * tg); }
  }
  let inv = 1.0 / dw;
  let t0 = (vec3f(0.0) - ro) * inv;
  let t1 = (cam.boxSize - ro) * inv;
  let tmin = max(max(min(t0.x, t1.x), min(t0.y, t1.y)), min(t0.z, t1.z));
  let tmax = min(min(max(t0.x, t1.x), max(t0.y, t1.y)), max(t0.z, t1.z));
  if (tmax > max(tmin, 0.0) && tmax < t - 1e-4) {
    let p = ro + dw * tmax;
    if (p.y < cam.boxSize.y - 1e-3 && p.y > 1e-3) {
      // the exit face is one of the four side walls
      let e = 1e-3;
      var n = vec3f(0.0);
      if (p.x < e) { n = vec3f(1.0, 0.0, 0.0); } else if (p.x > cam.boxSize.x - e) { n = vec3f(-1.0, 0.0, 0.0); }
      else if (p.z < e) { n = vec3f(0.0, 0.0, 1.0); } else { n = vec3f(0.0, 0.0, -1.0); }
      t = tmax; hit = true; col = tiles(p, n);
      // the map is relative to straight light on the floor (irradiance L.y); a wall gets L·n
      if (cam.caustics > 0.0 && (n.x > 0.5 || n.z > 0.5)) {
        // keep clear of the corner: triangles folded onto both walls spread over the empty corner quadrant
        // of the map, so the first ~2 cm are underfilled
        let e2 = 0.025;
        let u = select(vec2f(max(p.x, e2), -p.y), vec2f(-p.y, max(p.z, e2)), n.x > 0.5);
        let rel = causticAt(u) * cam.lightDir.y / max(dot(cam.lightDir, n), 0.05);
        col *= mix(1.0, rel, cam.caustics);
      }
    }
  }
  // sphere obstacle (a stone-coloured ball standing in the water)
  if (cam.obstacle.w > 0.0) {
    let oc = ro - cam.obstacle.xyz;
    let b = dot(oc, dw);
    let c = dot(oc, oc) - cam.obstacle.w * cam.obstacle.w;
    let disc = b * b - c;
    if (disc > 0.0) {
      let ts = -b - sqrt(disc);
      if (ts > 0.0 && ts < t) {
        t = ts; hit = true;
        let p = ro + dw * ts;
        let n = normalize(p - cam.obstacle.xyz);
        let light = normalize(vec3f(0.4, 0.8, 0.35));
        let diff = 0.35 + 0.65 * max(dot(n, light), 0.0);
        let spec = pow(max(dot(reflect(dw, n), light), 0.0), 40.0) * 0.25;
        col = vec3f(0.62, 0.52, 0.42) * diff + vec3f(spec);
      }
    }
  }
  var depth = 1.0;
  if (hit) {
    let clip = cam.proj * cam.view * vec4f(ro + dw * t, 1.0);
    depth = clamp(clip.z / clip.w, 0.0, 1.0);
  }
  return SceneOut(vec4f(col, 1.0), depth);
}`,P=`${N}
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
}`,F=`${N}
@group(0) @binding(1) var src: texture_2d<f32>;
@group(0) @binding(2) var<uniform> dir: vec4f;
fn ldz(px: vec2i) -> f32 {
  let dims = vec2i(textureDimensions(src)) - vec2i(1);
  return textureLoad(src, clamp(px, vec2i(0), dims), 0).r;
}
fn bilateral(px: vec2i, z: f32, d: vec2i, R: i32, sig: f32) -> f32 {
  var sum = 0.0;
  var wsum = 0.0;
  for (var k = -R; k <= R; k++) {
    let s = ldz(px + d * k);
    if (s <= 0.0) { continue; }
    let ws = exp(-f32(k * k) / (2.0 * sig * sig));
    let dr = (s - z) * cam.filterFalloff;
    let w = ws * exp(-dr * dr);
    sum += s * w; wsum += w;
  }
  return sum / max(wsum, 1e-6);
}
// One side of the 1D narrow-range walk. out[k] = the tap's depth after clamping, or -1 if rejected.
fn nrfSide(px: vec2i, z: f32, d: vec2i, R: i32, out: ptr<function, array<f32, 32>>) {
  var front = z - cam.nrfThreshold;
  var back = z + cam.nrfThreshold;
  for (var k = 1; k <= R; k++) {
    var s = ldz(px + d * k);
    if (s > 0.0 && s < front) { (*out)[k] = -1.0; continue; }
    if (s <= 0.0 || s > back) { s = z + cam.nrfClamp; }
    else { front = min(front, s - cam.nrfThreshold); back = max(back, s + cam.nrfThreshold); }
    (*out)[k] = s;
  }
}
@fragment fn fsSmooth(in: FsIn) -> @location(0) f32 {
  let px = vec2i(in.pos.xy);
  let z = ldz(px);
  if (z <= 0.0) { return 0.0; }
  // the world-space radius in pixels; past maxFilterPx taps go every 2nd, 3rd … pixel, so the filter
  // keeps its world size at high resolutions and close up (it was capped at 24 px until 2026-12-11:
  // research_notes/groundtruth.md) while the tap count stays bounded
  // (a negative maxFilterPx selects the old cap, for tools/groundtruth.mjs)
  let cap = abs(cam.maxFilterPx);
  let rw = clamp(cam.filterRadius * cam.focal.y * 0.5 * cam.size.y / z, 1.0, select(4.0 * cap, cap, cam.maxFilterPx < 0.0));
  let stride = max(i32(ceil(rw / cap)), 1);
  let rpx = rw / f32(stride); // in taps
  let R = min(i32(ceil(rpx)), 31);
  let d = vec2i(dir.xy) * stride;
  if (cam.filterMode < 0.5) { return bilateral(px, z, d, R, max(rpx * 0.5, 0.5)); }
  let sig = max(rpx / 3.0, 0.5);
  var pos: array<f32, 32>;
  var neg: array<f32, 32>;
  nrfSide(px, z, d, R, &pos);
  nrfSide(px, z, -d, R, &neg);
  var sum = z;
  var wsum = 1.0;
  for (var k = 1; k <= R; k++) {
    // a tap rejected on one side also drops its mirror partner (symmetric kernel)
    if (pos[k] < 0.0 || neg[k] < 0.0) { continue; }
    let w = exp(-f32(k * k) / (2.0 * sig * sig));
    sum += w * (pos[k] + neg[k]); wsum += 2.0 * w;
  }
  return sum / wsum;
}
const BIL2D_TAPS = 8.0;
// full 2D bilateral filter with the same footprint, spatial sigma and range weight as the separable one
// (renderer.bilateral2D, for tools/groundtruth.mjs: how much the separable approximation changes)
@fragment fn fsBilateral2D(in: FsIn) -> @location(0) f32 {
  let px = vec2i(in.pos.xy);
  let z = ldz(px);
  if (z <= 0.0) { return 0.0; }
  let cap = abs(cam.maxFilterPx);
  let rw = clamp(cam.filterRadius * cam.focal.y * 0.5 * cam.size.y / z, 1.0, select(4.0 * cap, cap, cam.maxFilterPx < 0.0));
  // at most BIL2D_TAPS taps per side, spread over the same pixel radius: the full (2·24+1)² window
  // takes long enough at 720p and above for the GPU to drop the pass
  let stride = max(i32(ceil(rw / BIL2D_TAPS)), 1);
  let rpx = rw / f32(stride);
  let R = i32(ceil(rpx));
  let sig = max(rpx * 0.5, 0.5);
  var sum = 0.0;
  var wsum = 0.0;
  for (var j = -R; j <= R; j++) {
    for (var i = -R; i <= R; i++) {
      let s = ldz(px + vec2i(i, j) * stride);
      if (s <= 0.0) { continue; }
      let ws = exp(-f32(i * i + j * j) / (2.0 * sig * sig));
      let dr = (s - z) * cam.filterFalloff;
      let w = ws * exp(-dr * dr);
      sum += s * w; wsum += w;
    }
  }
  return sum / max(wsum, 1e-6);
}
// final 2D narrow-range pass, fixed radius 4 (no range extension)
@fragment fn fsSmooth2D(in: FsIn) -> @location(0) f32 {
  let px = vec2i(in.pos.xy);
  let z = ldz(px);
  if (z <= 0.0) { return 0.0; }
  let R = 4;
  let sig = 4.0 / 3.0;
  var sum = 0.0;
  var wsum = 0.0;
  for (var j = -R; j <= R; j++) {
    for (var i = -R; i <= R; i++) {
      var s = ldz(px + vec2i(i, j));
      if (s > 0.0 && s < z - cam.nrfThreshold) { continue; }
      if (s <= 0.0 || s > z + cam.nrfThreshold) { s = z + cam.nrfClamp; }
      let w = exp(-f32(i * i + j * j) / (2.0 * sig * sig));
      sum += w * s; wsum += w;
    }
  }
  return sum / wsum;
}
// Separable Gaussian blur of the thickness buffer at half resolution. dir.z = 1 for the first pass,
// which reads the full-resolution buffer (2×2 box per half-res texel); sigma is in full-res pixels.
fn thickTap(p: vec2i, full: bool) -> f32 {
  if (!full) { return ldz(p); }
  let b = p * 2;
  return 0.25 * (ldz(b) + ldz(b + vec2i(1, 0)) + ldz(b + vec2i(0, 1)) + ldz(b + vec2i(1, 1)));
}
@fragment fn fsBlurThick(in: FsIn) -> @location(0) f32 {
  let px = vec2i(in.pos.xy);
  let d = vec2i(dir.xy);
  let full = dir.z > 0.5;
  let sig = max(cam.thickBlurPx * 0.5, 0.5);
  let R = i32(ceil(2.5 * sig));
  var sum = 0.0;
  var wsum = 0.0;
  for (var k = -R; k <= R; k++) {
    let w = exp(-f32(k * k) / (2.0 * sig * sig));
    sum += w * thickTap(px + d * k, full); wsum += w;
  }
  return sum / wsum;
}`,I=`${N}
@group(0) @binding(1) var src: texture_2d<f32>;
@group(0) @binding(2) var rawFull: texture_2d<f32>;
@fragment fn fsDown(in: FsIn) -> @location(0) f32 {
  let dims = vec2i(textureDimensions(src)) - vec2i(1);
  let b = vec2i(in.pos.xy) * 2;
  var z = 1e30;
  for (var k = 0; k < 4; k++) {
    let s = textureLoad(src, min(b + vec2i(k & 1, k >> 1), dims), 0).r;
    if (s > 0.0) { z = min(z, s); }
  }
  return select(0.0, z, z < 1e29);
}
@fragment fn fsUp(in: FsIn) -> @location(0) f32 {
  let px = vec2i(in.pos.xy);
  let zr = textureLoad(rawFull, px, 0).r;
  if (zr <= 0.0) { return 0.0; }
  let dims = vec2i(textureDimensions(src)) - vec2i(1);
  let mu = 1.0 / cam.filterFalloff;
  let zc = textureLoad(src, min(px / 2, dims), 0).r;
  if (zc <= 0.0) { return zr; }
  // bilinear over the four nearest half-res texels, skipping empty ones and ones across a depth edge
  let hp = (vec2f(px) + 0.5) * 0.5 - 0.5;
  let b = vec2i(floor(hp));
  let f = hp - floor(hp);
  var sum = 0.0;
  var wsum = 0.0;
  for (var k = 0; k < 4; k++) {
    let o = vec2i(k & 1, k >> 1);
    let s = textureLoad(src, clamp(b + o, vec2i(0), dims), 0).r;
    let w = select(1.0 - f.x, f.x, o.x == 1) * select(1.0 - f.y, f.y, o.y == 1);
    if (s > 0.0 && abs(s - zc) < mu) { sum += w * s; wsum += w; }
  }
  return select(zc, sum / wsum, wsum > 1e-4);
}
fn nb(px: vec2i, zc: f32, mu: f32) -> f32 {
  let dims = vec2i(textureDimensions(src)) - vec2i(1);
  let z = textureLoad(src, clamp(px, vec2i(0), dims), 0).r;
  if (z <= 0.0 || abs(z - zc) > mu) { return zc; }
  return z;
}
fn nbRaw(px: vec2i) -> f32 {
  let dims = vec2i(textureDimensions(src)) - vec2i(1);
  return textureLoad(src, clamp(px, vec2i(0), dims), 0).r;
}
fn isEdge(zn: f32, zo: f32, zc: f32, mu: f32) -> bool {
  if (zn <= 0.0) { return true; }
  let s = abs(zn - zc);
  if (s <= mu) { return false; }
  if (zo <= 0.0) { return true; }
  return s > cam.cfEdgeK * abs(zo - zc);
}
@fragment fn fsCurvature(in: FsIn) -> @location(0) f32 {
  let px = vec2i(in.pos.xy);
  let z = textureLoad(src, px, 0).r;
  if (z <= 0.0) { return 0.0; }
  let mu = 1.0 / cam.filterFalloff;
  {
    let dims = vec2i(textureDimensions(src)) - vec2i(1);
    var cnt = 0;
    var acc = 0.0;
    for (var k = 0; k < 4; k++) {
      let o = select(vec2i(0, 1 - 2 * (k & 1)), vec2i(1 - 2 * (k & 1), 0), k < 2);
      let s = textureLoad(src, clamp(px + o, vec2i(0), dims), 0).r;
      if (s > 0.0 && s < z - mu) { cnt++; acc += s; }
    }
    if (cnt >= 3) { return acc / f32(cnt); }
  }
  var zr = nb(px + vec2i(1, 0), z, mu);
  var zl = nb(px - vec2i(1, 0), z, mu);
  var zd = nb(px + vec2i(0, 1), z, mu);
  var zu = nb(px - vec2i(0, 1), z, mu);
  if (cam.cfEdge > 1.5) {
    // as written in van der Laan et al. 2009, sec. 3.2: where the depth jumps (here: by more than
    // mu, or to empty) the spatial derivatives are forced to 0, so the pixel does not move
    if ((zr == z && nbRaw(px + vec2i(1, 0)) != z) || (zl == z && nbRaw(px - vec2i(1, 0)) != z)
        || (zd == z && nbRaw(px + vec2i(0, 1)) != z) || (zu == z && nbRaw(px - vec2i(0, 1)) != z)) { return z; }
  } else if (cam.cfEdge > 0.5) {
    // slope-relative edges: on a steep but smooth slope both neighbours step by more than mu.
    // A neighbour is an edge only if it is empty or steps more than mu and more than 3× the
    // opposite side; an edge neighbour is replaced by the mirror of the opposite one (zero second
    // derivative), not by the centre value, which would read as a large false curvature.
    let rx = vec2f(nbRaw(px + vec2i(1, 0)), nbRaw(px - vec2i(1, 0)));
    let ry = vec2f(nbRaw(px + vec2i(0, 1)), nbRaw(px - vec2i(0, 1)));
    let ex = vec2<bool>(isEdge(rx.x, rx.y, z, mu), isEdge(rx.y, rx.x, z, mu));
    let ey = vec2<bool>(isEdge(ry.x, ry.y, z, mu), isEdge(ry.y, ry.x, z, mu));
    zr = select(rx.x, select(2.0 * z - rx.y, z, ex.y), ex.x);
    zl = select(rx.y, select(2.0 * z - rx.x, z, ex.x), ex.y);
    zd = select(ry.x, select(2.0 * z - ry.y, z, ey.y), ey.x);
    zu = select(ry.y, select(2.0 * z - ry.x, z, ey.x), ey.y);
  }
  let zx = 0.5 * (zr - zl);
  let zy = 0.5 * (zd - zu);
  let zxx = zr + zl - 2.0 * z;
  let zyy = zd + zu - 2.0 * z;
  let zxy = 0.25 * (nb(px + vec2i(1, 1), z, mu) - nb(px + vec2i(1, -1), z, mu)
                  - nb(px + vec2i(-1, 1), z, mu) + nb(px + vec2i(-1, -1), z, mu));
  let V = vec2f(textureDimensions(src));
  let Cx = 2.0 / (V.x * cam.focal.x);
  let Cy = 2.0 / (V.y * cam.focal.y);
  let Cx2 = Cx * Cx;
  let Cy2 = Cy * Cy;
  let D = Cy2 * zx * zx + Cx2 * zy * zy + Cx2 * Cy2 * z * z;
  let dDx = 2.0 * (Cy2 * zx * zxx + Cx2 * zy * zxy + Cx2 * Cy2 * z * zx);
  let dDy = 2.0 * (Cy2 * zx * zxy + Cx2 * zy * zyy + Cx2 * Cy2 * z * zy);
  let Ex = 0.5 * zx * dDx - zxx * D;
  let Ey = 0.5 * zy * dDy - zyy * D;
  let H = 0.5 * (Cy * Ex + Cx * Ey) / (D * sqrt(D));
  let dt = 0.4 * min(Cx, Cy) * z;
  return z - dt * H;
}`,oe=`${N}
@group(0) @binding(1) var depthSmooth: texture_2d<f32>;
@group(0) @binding(2) var depthRaw: texture_2d<f32>;
@group(0) @binding(3) var thickTex: texture_2d<f32>;
@group(0) @binding(4) var sceneTex: texture_2d<f32>;
@group(0) @binding(5) var normalTex: texture_2d<f32>; // view-space normals (marching-cubes mesh)

fn ld(t: texture_2d<f32>, p: vec2i) -> f32 {
  return textureLoad(t, clamp(p, vec2i(0), vec2i(cam.size) - vec2i(1)), 0).r;
}
// thickness, bilinearly upsampled if the (blurred) buffer is at a lower resolution
fn thickAt(px: vec2i) -> f32 {
  let dims = vec2i(textureDimensions(thickTex));
  if (dims.x >= i32(cam.size.x)) { return ld(thickTex, px); }
  let hp = (vec2f(px) + 0.5) * vec2f(dims) / cam.size - 0.5;
  let b = vec2i(floor(hp));
  let f = hp - floor(hp);
  let m = dims - vec2i(1);
  let t00 = textureLoad(thickTex, clamp(b, vec2i(0), m), 0).r;
  let t10 = textureLoad(thickTex, clamp(b + vec2i(1, 0), vec2i(0), m), 0).r;
  let t01 = textureLoad(thickTex, clamp(b + vec2i(0, 1), vec2i(0), m), 0).r;
  let t11 = textureLoad(thickTex, clamp(b + vec2i(1, 1), vec2i(0), m), 0).r;
  return mix(mix(t00, t10, f.x), mix(t01, t11, f.x), f.y);
}
// Normals from depth: per axis, use the one-sided difference with the smaller |dz|.
// This is the standard way to avoid smearing across silhouettes.
fn normalFrom(t: texture_2d<f32>, px: vec2i) -> vec3f {
  let z = ld(t, px);
  let p = viewPos(px, z);
  let zr = ld(t, px + vec2i(1, 0));
  let zl = ld(t, px - vec2i(1, 0));
  let zu = ld(t, px - vec2i(0, 1)); // screen up = view +y
  let zd = ld(t, px + vec2i(0, 1));
  var ddx = viewPos(px + vec2i(1, 0), zr) - p;
  let ddx2 = p - viewPos(px - vec2i(1, 0), zl);
  if (zr <= 0.0 || (zl > 0.0 && abs(ddx2.z) < abs(ddx.z))) { ddx = ddx2; }
  var ddy = viewPos(px - vec2i(0, 1), zu) - p;
  let ddy2 = p - viewPos(px + vec2i(0, 1), zd);
  if (zu <= 0.0 || (zd > 0.0 && abs(ddy2.z) < abs(ddy.z))) { ddy = ddy2; }
  let c = cross(ddx, ddy);
  if (dot(c, c) < 1e-20) { return vec3f(0.0, 0.0, 1.0); }
  var n = normalize(c);
  if (n.z < 0.0) { n = -n; }
  return n;
}
fn depthVis(z: f32) -> vec3f {
  if (z <= 0.0) { return vec3f(0.0); }
  return vec3f(clamp(0.5 + (cam.camDist - z) / 2.5, 0.0, 1.0));
}
@fragment fn fsShade(in: FsIn) -> @location(0) vec4f {
  let px = vec2i(in.pos.xy);
  let bg = textureLoad(sceneTex, px, 0).rgb;
  let z = ld(depthSmooth, px);
  let th = thickAt(px);
  let mode = i32(cam.mode);
  if (mode == 1) { return vec4f(depthVis(ld(depthRaw, px)), 1.0); }
  if (mode == 2) { return vec4f(depthVis(z), 1.0); }
  if (mode == 4) {
    let t = 1.0 - exp(-th * 2.0);
    return vec4f(t, t * t, 0.25 * t + 0.1 * sqrt(t), 1.0);
  }
  if (mode == 5) { return vec4f(bg, 1.0); }
  if (mode == 6) {
    if (ld(depthRaw, px) <= 0.0) { return vec4f(bg * 0.3, 1.0); }
    return vec4f(normalFrom(depthRaw, px) * 0.5 + 0.5, 1.0);
  }
  if (z <= 0.0) {
    if (mode == 3) { return vec4f(bg * 0.3, 1.0); }
    return vec4f(bg, 1.0);
  }
  // normalSource 1: the mesh's interpolated normals; otherwise from the (smoothed) depth
  let n = select(normalFrom(depthSmooth, px), normalize(textureLoad(normalTex, px, 0).xyz), cam.normalSource > 0.5);
  if (mode == 3) { return vec4f(n * 0.5 + 0.5, 1.0); }

  let p = viewPos(px, z);
  let V = normalize(-p);
  let ndv = max(dot(n, V), 0.0);
  let F = 0.02 + 0.98 * pow(1.0 - ndv, 5.0); // Schlick, water F0 ≈ 0.02
  let nW = (cam.invView * vec4f(n, 0.0)).xyz;
  let vW = (cam.invView * vec4f(-V, 0.0)).xyz;
  let refl = env(reflect(vW, nW));
  // refraction: offset the background lookup along the screen-space normal, scaled by thickness
  let off = vec2f(n.x, -n.y) * cam.refractScale * min(th, 1.0);
  let refr = textureLoad(sceneTex, clamp(px + vec2i(off), vec2i(0), vec2i(cam.size) - vec2i(1)), 0).rgb;
  // Beer–Lambert absorption by thickness, plus a little in-scattered colour
  let T = exp(-cam.absorb * th);
  let water = refr * T + vec3f(0.03, 0.16, 0.24) * (1.0 - T);
  let H = normalize(cam.lightDirView + V);
  let spec = pow(max(dot(n, H), 0.0), 400.0) * 3.0;
  let col = mix(water, refl, F) + vec3f(spec);
  return vec4f(col, 1.0);
}`,L=`${N}
@group(0) @binding(1) var<storage, read> particles: array<vec4f>;
@group(0) @binding(2) var<storage, read> aniso: array<vec4f>;
struct AV { @builtin(position) pos: vec4f, @location(0) pv: vec3f, @location(1) @interpolate(flat) ii: u32 }
fn minEig(A: mat3x3f) -> f32 {
  let q = (A[0][0] + A[1][1] + A[2][2]) / 3.0;
  let p1 = A[1][0] * A[1][0] + A[2][0] * A[2][0] + A[2][1] * A[2][1];
  let p2 = (A[0][0] - q) * (A[0][0] - q) + (A[1][1] - q) * (A[1][1] - q) + (A[2][2] - q) * (A[2][2] - q) + 2.0 * p1;
  let p = sqrt(p2 / 6.0);
  if (p < 1e-6) { return q; }
  let B = (A - mat3x3f(vec3f(q, 0.0, 0.0), vec3f(0.0, q, 0.0), vec3f(0.0, 0.0, q))) * (1.0 / p);
  let r = clamp(determinant(B) * 0.5, -1.0, 1.0);
  let phi = acos(r) / 3.0;
  return q + 2.0 * p * cos(phi + 2.0943951); // the smallest of the three roots
}
@vertex fn vsAniso(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> AV {
  var corners = array<vec2f, 6>(vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0),
                                vec2f(-1.0, -1.0), vec2f(1.0, 1.0), vec2f(-1.0, 1.0));
  let uv = corners[vi];
  let a0 = aniso[4u * ii];
  let G = mat3x3f(aniso[4u * ii + 1u].xyz, aniso[4u * ii + 2u].xyz, aniso[4u * ii + 3u].xyz);
  let c = (cam.view * vec4f(a0.xyz, 1.0)).xyz;
  if (particles[ii].w < cam.sprayDensity) { return AV(vec4f(2.0, 2.0, 2.0, 1.0), c, ii); }
  // longest semi-axis = 1 / smallest eigenvalue of G (closed form for symmetric 3×3, Smith 1961)
  let R = cam.radius * cam.anisoScale / minEig(G);
  // pull the quad towards the camera so it isn't clipped by the ellipsoid's front
  let p = c + vec3f(uv * R * 1.05, R);
  return AV(cam.proj * vec4f(p, 1.0), p, ii);
}
struct DepthOut { @location(0) depth: f32, @builtin(frag_depth) fragDepth: f32 }
@fragment fn fsAnisoDepth(in: AV) -> DepthOut {
  let i = in.ii;
  let a0 = aniso[4u * i];
  let G = mat3x3f(aniso[4u * i + 1u].xyz, aniso[4u * i + 2u].xyz, aniso[4u * i + 3u].xyz); // symmetric
  let dw = normalize((cam.invView * vec4f(in.pv, 0.0)).xyz);
  let r = cam.radius * cam.anisoScale;
  let o = G * (cam.eye - a0.xyz) / r;
  let d = G * dw / r;
  let A = dot(d, d); let B = dot(o, d); let C = dot(o, o) - 1.0;
  let disc = B * B - A * C;
  if (disc < 0.0) { discard; }
  let t = (-B - sqrt(disc)) / A;
  let pv = (cam.view * vec4f(cam.eye + dw * t, 1.0)).xyz;
  let clip = cam.proj * vec4f(pv, 1.0);
  return DepthOut(-pv.z, clip.z / clip.w);
}`,R=`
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
`,z=`${R}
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
}`,se=`${R}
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
}`,ce=`${R}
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
}`,B=(e,t)=>e[0]*t[0]+e[1]*t[1]+e[2]*t[2],le=(e,t)=>[e[1]*t[2]-e[2]*t[1],e[2]*t[0]-e[0]*t[2],e[0]*t[1]-e[1]*t[0]],V=e=>{let t=Math.hypot(...e);return[e[0]/t,e[1]/t,e[2]/t]},H=class{device;sim;lightWidth=512;cellPx=4;iterations=3;floorRes=256;splatRel=.6;map;fsize;lsize;nodes;depth;uX;uY;zA;zB;hits;pDepth;pMesh;pSplat;pInit;pSmooth;pRefract;bg={};L;u;v;o;ext;sMax;sRange;constructor(e,t,n){this.device=e,this.sim=t;let r=e,i=t.box,a=new URLSearchParams(location.search);a.has(`cc`)&&(this.cellPx=Number(a.get(`cc`))),a.has(`ci`)&&(this.iterations=Number(a.get(`ci`))),a.has(`cw`)&&(this.lightWidth=Number(a.get(`cw`))),this.L=V(n),this.u=V(le([0,1,0],this.L)),this.v=le(this.L,this.u);let o=[];for(let e of[0,i[0]])for(let t of[0,i[1]])for(let n of[0,i[2]])o.push([e,t,n]);let s=o.map(e=>B(e,this.u)),c=o.map(e=>B(e,this.v)),l=o.map(e=>B(e,this.L)),u=.05;if(this.o=[Math.min(...s)-u,Math.min(...c)-u],this.ext=[Math.max(...s)-this.o[0]+u,Math.max(...c)-this.o[1]+u],this.sMax=Math.max(...l)+u,this.sRange=this.sMax-Math.min(...l)+u,this.lsize=[this.lightWidth,Math.round(this.lightWidth*this.ext[1]/this.ext[0])],this.nodes=[Math.ceil(this.lsize[0]/this.cellPx)+1,Math.ceil(this.lsize[1]/this.cellPx)+1],!(this.L[0]>0&&this.L[2]>0))throw Error(`caustics: the wall unfolding assumes light from +x, +z`);this.fsize=[Math.round((i[0]+i[1])*this.floorRes),Math.round((i[2]+i[1])*this.floorRes)],this.depth=r.createTexture({label:`cauDepth`,size:this.lsize,format:`depth32float`,usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING}),this.map=r.createTexture({label:`causticMap`,size:this.fsize,format:`r16float`,usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_SRC});let d=()=>r.createBuffer({size:128,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});this.uX=d(),this.uY=d();let f=this.nodes[0]*this.nodes[1],p=e=>r.createBuffer({size:e,usage:GPUBufferUsage.STORAGE});this.zA=p(f*4),this.zB=p(f*4),this.hits=p(f*16);let m=r.createShaderModule({label:`cauDepth`,code:z});this.pDepth=r.createRenderPipeline({label:`cauDepth`,layout:`auto`,vertex:{module:m,entryPoint:`vs`},fragment:{module:m,entryPoint:`fs`,targets:[]},depthStencil:{format:`depth32float`,depthWriteEnabled:!0,depthCompare:`less`}});let h=r.createShaderModule({label:`cauNodes`,code:se}),g=e=>r.createComputePipeline({label:`cau.`+e,layout:`auto`,compute:{module:h,entryPoint:e}});this.pInit=g(`init`),this.pSmooth=g(`smoothNodes`),this.pRefract=g(`refractNodes`);let _=r.createShaderModule({label:`cauMap`,code:ce}),v={format:`r16float`,blend:{color:{srcFactor:`one`,dstFactor:`one`},alpha:{srcFactor:`one`,dstFactor:`one`}}},y=(e,t)=>r.createRenderPipeline({label:`cau.`+e,layout:`auto`,vertex:{module:_,entryPoint:e},fragment:{module:_,entryPoint:t,targets:[v]},primitive:{cullMode:`none`}});this.pMesh=y(`vsMesh`,`fsMesh`),this.pSplat=y(`vsSplat`,`fsSplat`);let b=(e,t)=>r.createBindGroup({layout:e.getBindGroupLayout(0),entries:t}),x=e=>({binding:0,resource:{buffer:e}}),S=(e,t)=>({binding:e,resource:{buffer:t}});this.bg.depth=b(this.pDepth,[x(this.uX),S(1,t.buffers.pos)]),this.bg.init=b(this.pInit,[x(this.uX),{binding:1,resource:this.depth.createView()},S(3,this.zA)]),this.bg.x=b(this.pSmooth,[x(this.uX),S(2,this.zA),S(3,this.zB)]),this.bg.y=b(this.pSmooth,[x(this.uY),S(2,this.zB),S(3,this.zA)]),this.bg.refract=b(this.pRefract,[x(this.uX),S(2,this.zA),S(4,this.hits)]),this.bg.mesh=b(this.pMesh,[x(this.uX),S(1,this.zA),S(2,this.hits)]),this.bg.splat=b(this.pSplat,[x(this.uX),S(1,this.zA),S(2,this.hits)])}writeParams(e,t){let n=(n,r)=>{let i=new ArrayBuffer(128),a=new Float32Array(i),o=new Uint32Array(i),s=new Int32Array(i);a.set(this.L,0),a[3]=e,a.set(this.u,4),a[7]=this.sMax,a.set(this.v,8),a[11]=this.sRange,a.set(this.o,12),a.set(this.ext,14),a.set(this.sim.box,16),a[19]=t,a.set(this.lsize,20),a[22]=this.cellPx,a[23]=4*e,o[24]=this.nodes[0],o[25]=this.nodes[1],s[26]=n,s[27]=r;let c=this.cellPx*this.ext[0]/this.lsize[0]*this.floorRes/Math.max(this.L[1],.2);return a.set(this.fsize,28),a[30]=1/1.33,a[31]=this.splatRel*c,i};this.device.queue.writeBuffer(this.uX,0,n(1,0)),this.device.queue.writeBuffer(this.uY,0,n(0,1))}encode(e,t,n,r){let i=e.beginRenderPass({...r?{timestampWrites:r}:{},colorAttachments:[],depthStencilAttachment:{view:this.depth.createView(),depthClearValue:1,depthLoadOp:`clear`,depthStoreOp:`store`}});i.setPipeline(this.pDepth),i.setBindGroup(0,this.bg.depth),i.draw(6,this.sim.n),i.end();let a=Math.ceil(this.nodes[0]/8),o=Math.ceil(this.nodes[1]/8),s=e.beginComputePass(n?{timestampWrites:n}:{});s.setPipeline(this.pInit),s.setBindGroup(0,this.bg.init),s.dispatchWorkgroups(a,o),s.setPipeline(this.pSmooth);for(let e=0;e<this.iterations;e++)s.setBindGroup(0,this.bg.x),s.dispatchWorkgroups(a,o),s.setBindGroup(0,this.bg.y),s.dispatchWorkgroups(a,o);s.setPipeline(this.pRefract),s.setBindGroup(0,this.bg.refract),s.dispatchWorkgroups(a,o),s.end(),i=e.beginRenderPass({colorAttachments:[{view:this.map.createView(),loadOp:`clear`,storeOp:`store`,clearValue:[0,0,0,0]}]}),t===2?(i.setPipeline(this.pSplat),i.setBindGroup(0,this.bg.splat),i.draw(6,this.nodes[0]*this.nodes[1])):(i.setPipeline(this.pMesh),i.setBindGroup(0,this.bg.mesh),i.draw((this.nodes[0]-1)*(this.nodes[1]-1)*6)),i.end()}},U=`
struct Vol {
  dims: vec3u, n: u32,
  voxel: f32, radius: f32, norm: f32, iso: f32,
  step: f32, maxSteps: f32, maxVerts: f32, pad1: f32,
  box: vec3f, pad2: f32,
}`,ue=4096,de=`${U}
@group(0) @binding(0) var<uniform> vol: Vol;
@group(0) @binding(1) var<storage, read> particles: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> grid: array<atomic<u32>>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (i >= vol.n) { return; }
  let p = particles[i].xyz / vol.voxel; // in voxel units; voxel centres at integer coordinates
  let R = vol.radius / vol.voxel;
  let lo = vec3i(max(ceil(p - R), vec3f(0.0)));
  let hi = vec3i(min(floor(p + R), vec3f(vol.dims) - 1.0));
  let invR2 = 1.0 / (R * R);
  for (var z = lo.z; z <= hi.z; z++) {
  for (var y = lo.y; y <= hi.y; y++) {
  for (var x = lo.x; x <= hi.x; x++) {
    let d = vec3f(f32(x), f32(y), f32(z)) - p;
    let q = 1.0 - dot(d, d) * invR2;
    if (q <= 0.0) { continue; }
    let idx = u32(x) + vol.dims.x * (u32(y) + vol.dims.y * u32(z));
    atomicAdd(&grid[idx], u32(q * q * q * ${ue}));
  }}}
}`,fe=`${U}
@group(0) @binding(0) var<uniform> vol: Vol;
@group(0) @binding(1) var<storage, read> aniso: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> grid: array<atomic<u32>>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (i >= vol.n) { return; }
  let a0 = aniso[4u * i]; let g0 = aniso[4u * i + 1u]; let g1 = aniso[4u * i + 2u]; let g2 = aniso[4u * i + 3u];
  let p = a0.xyz / vol.voxel;
  let R = vol.radius / vol.voxel;
  let e = R * vec3f(g0.w, g1.w, g2.w);
  let lo = vec3i(max(ceil(p - e), vec3f(0.0)));
  let hi = vec3i(min(floor(p + e), vec3f(vol.dims) - 1.0));
  let invR2 = 1.0 / (R * R);
  for (var z = lo.z; z <= hi.z; z++) {
  for (var y = lo.y; y <= hi.y; y++) {
  for (var x = lo.x; x <= hi.x; x++) {
    let d = vec3f(f32(x), f32(y), f32(z)) - p;
    let g = vec3f(dot(g0.xyz, d), dot(g1.xyz, d), dot(g2.xyz, d));
    let q = 1.0 - dot(g, g) * invR2;
    if (q <= 0.0) { continue; }
    let idx = u32(x) + vol.dims.x * (u32(y) + vol.dims.y * u32(z));
    atomicAdd(&grid[idx], u32(a0.w * q * q * q * ${ue}));
  }}}
}`,pe=`${U}
@group(0) @binding(0) var<uniform> vol: Vol;
@group(0) @binding(1) var<storage, read> grid: array<u32>;
@group(0) @binding(2) var dst: texture_storage_3d<rgba16float, write>;
@compute @workgroup_size(4, 4, 4)
fn main(@builtin(global_invocation_id) g: vec3u) {
  if (any(g >= vol.dims)) { return; }
  let v = f32(grid[g.x + vol.dims.x * (g.y + vol.dims.y * g.z)]) / ${ue} * vol.norm;
  textureStore(dst, g, vec4f(v, 0.0, 0.0, 0.0));
}`,me=`${N}
${U}
@group(0) @binding(1) var<uniform> vol: Vol;
@group(0) @binding(2) var dens: texture_3d<f32>;
@group(0) @binding(3) var lin: sampler;
@group(0) @binding(4) var sceneDepth: texture_depth_2d;
fn density(w: vec3f) -> f32 {
  // texel centres sit at integer voxel coordinates, i.e. world = index * voxel
  let uvw = (w / vol.voxel + 0.5) / vec3f(vol.dims);
  return textureSampleLevel(dens, lin, uvw, 0.0).r;
}
struct Out { @location(0) depth: f32, @location(1) thick: f32 }
@fragment fn fsMarch(in: FsIn) -> Out {
  let px = vec2i(in.pos.xy);
  let dv = viewPos(px, 1.0);                       // view-space point at eye depth 1
  let dir = normalize((cam.invView * vec4f(dv, 0.0)).xyz);
  let depthPerT = 1.0 / length(dv);                // eye depth per unit distance along the ray
  // ray / box intersection (the grid covers [0, box])
  let inv = 1.0 / dir;
  let t0 = (vec3f(0.0) - cam.eye) * inv;
  let t1 = (cam.boxSize - cam.eye) * inv;
  let tn = max(max(min(t0.x, t1.x), min(t0.y, t1.y)), min(t0.z, t1.z));
  let tf = min(min(max(t0.x, t1.x), max(t0.y, t1.y)), max(t0.z, t1.z));
  // stop at the background (scene depth is NDC; convert to eye depth, then to ray distance)
  let ndc = textureLoad(sceneDepth, px, 0);
  let sceneEye = cam.proj[3][2] / (ndc + cam.proj[2][2]);
  let tEnd = min(tf, sceneEye / depthPerT);
  var t = max(tn, 0.0);
  var out = Out(0.0, 0.0);
  if (t >= tEnd) { return out; }
  let h = vol.step;
  var hit = -1.0;
  var thick = 0.0;
  let steps = i32(min(ceil((tEnd - t) / h), vol.maxSteps));
  for (var k = 0; k < steps; k++) {
    let tk = t + h;
    let d = density(cam.eye + dir * tk);
    if (hit < 0.0 && d >= vol.iso) {
      // refine the crossing between t and tk by bisection
      var a = t; var b = tk;
      for (var r = 0; r < 5; r++) {
        let m = 0.5 * (a + b);
        if (density(cam.eye + dir * m) >= vol.iso) { b = m; } else { a = m; }
      }
      hit = b;
    }
    // path length inside the fluid, for absorption and refraction
    if (d >= vol.iso) { thick += h; }
    t = tk;
  }
  if (hit < 0.0) { return out; }
  out.depth = hit * depthPerT;
  out.thick = thick * cam.thicknessScale;
  return out;
}`,he=`${U}
@group(0) @binding(0) var<uniform> vol: Vol;
@group(0) @binding(1) var dens: texture_3d<f32>;
@group(0) @binding(2) var<storage, read> tri: array<i32>;
@group(0) @binding(3) var<storage, read_write> verts: array<vec4f>;
@group(0) @binding(4) var<storage, read_write> args: array<atomic<u32>>;
const CORNER = array<vec3i, 8>(vec3i(0, 0, 0), vec3i(1, 0, 0), vec3i(1, 1, 0), vec3i(0, 1, 0),
                               vec3i(0, 0, 1), vec3i(1, 0, 1), vec3i(1, 1, 1), vec3i(0, 1, 1));
const EA = array<u32, 12>(0u, 1u, 2u, 3u, 4u, 5u, 6u, 7u, 0u, 1u, 2u, 3u);
const EB = array<u32, 12>(1u, 2u, 3u, 0u, 5u, 6u, 7u, 4u, 4u, 5u, 6u, 7u);
// outside the grid counts as empty, so the surface closes where the fluid touches the tank walls
fn d(c: vec3i) -> f32 {
  if (any(c < vec3i(0)) || any(c >= vec3i(vol.dims))) { return 0.0; }
  return textureLoad(dens, c, 0).r;
}
fn grad(c: vec3i) -> vec3f {
  return vec3f(d(c + vec3i(1, 0, 0)) - d(c - vec3i(1, 0, 0)),
               d(c + vec3i(0, 1, 0)) - d(c - vec3i(0, 1, 0)),
               d(c + vec3i(0, 0, 1)) - d(c - vec3i(0, 0, 1)));
}
@compute @workgroup_size(4, 4, 4)
fn main(@builtin(global_invocation_id) g: vec3u) {
  // cubes run from -1 to dims-1 per axis (one layer outside the grid on each side)
  if (any(g > vol.dims)) { return; }
  let b = vec3i(g) - vec3i(1);
  var v: array<f32, 8>;
  var idx = 0u;
  for (var k = 0u; k < 8u; k++) {
    v[k] = d(b + CORNER[k]);
    if (v[k] < vol.iso) { idx |= 1u << k; }
  }
  if (idx == 0u || idx == 255u) { return; }
  var n = 0u;
  while (n < 15u && tri[idx * 16u + n] >= 0) { n++; }
  let base = atomicAdd(&args[0], n);
  if (base + n > u32(vol.maxVerts)) { return; }
  for (var m = 0u; m < n; m++) {
    let e = u32(tri[idx * 16u + m]);
    let a = EA[e];
    let c = EB[e];
    let t = clamp((vol.iso - v[a]) / (v[c] - v[a]), 0.0, 1.0);
    let ca = b + CORNER[a];
    let cb = b + CORNER[c];
    // closing faces outside the grid land just inside the walls (a quarter voxel, so they don't
    // z-fight with the tank geometry in the thickness pass)
    let inset = 0.25 * vol.voxel;
    let p = clamp(mix(vec3f(ca), vec3f(cb), t) * vol.voxel, vec3f(inset), vol.box - vec3f(inset));
    let gr = mix(grad(ca), grad(cb), t);
    verts[2u * (base + m)] = vec4f(p, 1.0);
    verts[2u * (base + m) + 1u] = vec4f(-gr / max(length(gr), 1e-6), 0.0); // outward = down the density
  }
}
// keep the draw within the buffer when the append overflowed
@compute @workgroup_size(1)
fn clampCount() {
  let c = atomicLoad(&args[0]);
  atomicStore(&args[0], min(c, u32(vol.maxVerts)));
}`,ge=`${N}
@group(0) @binding(1) var<storage, read> verts: array<vec4f>;
struct MV { @builtin(position) pos: vec4f, @location(0) vp: vec3f, @location(1) n: vec3f }
@vertex fn vsMesh(@builtin(vertex_index) vi: u32) -> MV {
  let vp = (cam.view * vec4f(verts[2u * vi].xyz, 1.0)).xyz;
  let n = (cam.view * vec4f(verts[2u * vi + 1u].xyz, 0.0)).xyz;
  return MV(cam.proj * vec4f(vp, 1.0), vp, n);
}
// thickness of a closed mesh: Σ back-face depths − Σ front-face depths (additive)
@fragment fn fsMeshThick(in: MV, @builtin(front_facing) ff: bool) -> @location(0) f32 {
  let z = -in.vp.z;
  return select(z, -z, ff) * cam.thicknessScale;
}
struct MO { @location(0) depth: f32, @location(1) normal: vec4f }
@fragment fn fsMeshDepth(in: MV) -> MO {
  return MO(-in.vp.z, vec4f(normalize(in.n), 1.0));
}`,_e=new Int32Array([-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,0,8,3,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,0,1,9,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,1,8,3,9,8,1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,1,2,10,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,0,8,3,1,2,10,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,9,2,10,0,2,9,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,2,8,3,2,10,8,10,9,8,-1,-1,-1,-1,-1,-1,-1,3,11,2,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,0,11,2,8,11,0,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,1,9,0,2,3,11,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,1,11,2,1,9,11,9,8,11,-1,-1,-1,-1,-1,-1,-1,3,10,1,11,10,3,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,0,10,1,0,8,10,8,11,10,-1,-1,-1,-1,-1,-1,-1,3,9,0,3,11,9,11,10,9,-1,-1,-1,-1,-1,-1,-1,9,8,10,10,8,11,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,4,7,8,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,4,3,0,7,3,4,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,0,1,9,8,4,7,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,4,1,9,4,7,1,7,3,1,-1,-1,-1,-1,-1,-1,-1,1,2,10,8,4,7,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,3,4,7,3,0,4,1,2,10,-1,-1,-1,-1,-1,-1,-1,9,2,10,9,0,2,8,4,7,-1,-1,-1,-1,-1,-1,-1,2,10,9,2,9,7,2,7,3,7,9,4,-1,-1,-1,-1,8,4,7,3,11,2,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,11,4,7,11,2,4,2,0,4,-1,-1,-1,-1,-1,-1,-1,9,0,1,8,4,7,2,3,11,-1,-1,-1,-1,-1,-1,-1,4,7,11,9,4,11,9,11,2,9,2,1,-1,-1,-1,-1,3,10,1,3,11,10,7,8,4,-1,-1,-1,-1,-1,-1,-1,1,11,10,1,4,11,1,0,4,7,11,4,-1,-1,-1,-1,4,7,8,9,0,11,9,11,10,11,0,3,-1,-1,-1,-1,4,7,11,4,11,9,9,11,10,-1,-1,-1,-1,-1,-1,-1,9,5,4,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,9,5,4,0,8,3,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,0,5,4,1,5,0,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,8,5,4,8,3,5,3,1,5,-1,-1,-1,-1,-1,-1,-1,1,2,10,9,5,4,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,3,0,8,1,2,10,4,9,5,-1,-1,-1,-1,-1,-1,-1,5,2,10,5,4,2,4,0,2,-1,-1,-1,-1,-1,-1,-1,2,10,5,3,2,5,3,5,4,3,4,8,-1,-1,-1,-1,9,5,4,2,3,11,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,0,11,2,0,8,11,4,9,5,-1,-1,-1,-1,-1,-1,-1,0,5,4,0,1,5,2,3,11,-1,-1,-1,-1,-1,-1,-1,2,1,5,2,5,8,2,8,11,4,8,5,-1,-1,-1,-1,10,3,11,10,1,3,9,5,4,-1,-1,-1,-1,-1,-1,-1,4,9,5,0,8,1,8,10,1,8,11,10,-1,-1,-1,-1,5,4,0,5,0,11,5,11,10,11,0,3,-1,-1,-1,-1,5,4,8,5,8,10,10,8,11,-1,-1,-1,-1,-1,-1,-1,9,7,8,5,7,9,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,9,3,0,9,5,3,5,7,3,-1,-1,-1,-1,-1,-1,-1,0,7,8,0,1,7,1,5,7,-1,-1,-1,-1,-1,-1,-1,1,5,3,3,5,7,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,9,7,8,9,5,7,10,1,2,-1,-1,-1,-1,-1,-1,-1,10,1,2,9,5,0,5,3,0,5,7,3,-1,-1,-1,-1,8,0,2,8,2,5,8,5,7,10,5,2,-1,-1,-1,-1,2,10,5,2,5,3,3,5,7,-1,-1,-1,-1,-1,-1,-1,7,9,5,7,8,9,3,11,2,-1,-1,-1,-1,-1,-1,-1,9,5,7,9,7,2,9,2,0,2,7,11,-1,-1,-1,-1,2,3,11,0,1,8,1,7,8,1,5,7,-1,-1,-1,-1,11,2,1,11,1,7,7,1,5,-1,-1,-1,-1,-1,-1,-1,9,5,8,8,5,7,10,1,3,10,3,11,-1,-1,-1,-1,5,7,0,5,0,9,7,11,0,1,0,10,11,10,0,-1,11,10,0,11,0,3,10,5,0,8,0,7,5,7,0,-1,11,10,5,7,11,5,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,10,6,5,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,0,8,3,5,10,6,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,9,0,1,5,10,6,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,1,8,3,1,9,8,5,10,6,-1,-1,-1,-1,-1,-1,-1,1,6,5,2,6,1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,1,6,5,1,2,6,3,0,8,-1,-1,-1,-1,-1,-1,-1,9,6,5,9,0,6,0,2,6,-1,-1,-1,-1,-1,-1,-1,5,9,8,5,8,2,5,2,6,3,2,8,-1,-1,-1,-1,2,3,11,10,6,5,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,11,0,8,11,2,0,10,6,5,-1,-1,-1,-1,-1,-1,-1,0,1,9,2,3,11,5,10,6,-1,-1,-1,-1,-1,-1,-1,5,10,6,1,9,2,9,11,2,9,8,11,-1,-1,-1,-1,6,3,11,6,5,3,5,1,3,-1,-1,-1,-1,-1,-1,-1,0,8,11,0,11,5,0,5,1,5,11,6,-1,-1,-1,-1,3,11,6,0,3,6,0,6,5,0,5,9,-1,-1,-1,-1,6,5,9,6,9,11,11,9,8,-1,-1,-1,-1,-1,-1,-1,5,10,6,4,7,8,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,4,3,0,4,7,3,6,5,10,-1,-1,-1,-1,-1,-1,-1,1,9,0,5,10,6,8,4,7,-1,-1,-1,-1,-1,-1,-1,10,6,5,1,9,7,1,7,3,7,9,4,-1,-1,-1,-1,6,1,2,6,5,1,4,7,8,-1,-1,-1,-1,-1,-1,-1,1,2,5,5,2,6,3,0,4,3,4,7,-1,-1,-1,-1,8,4,7,9,0,5,0,6,5,0,2,6,-1,-1,-1,-1,7,3,9,7,9,4,3,2,9,5,9,6,2,6,9,-1,3,11,2,7,8,4,10,6,5,-1,-1,-1,-1,-1,-1,-1,5,10,6,4,7,2,4,2,0,2,7,11,-1,-1,-1,-1,0,1,9,4,7,8,2,3,11,5,10,6,-1,-1,-1,-1,9,2,1,9,11,2,9,4,11,7,11,4,5,10,6,-1,8,4,7,3,11,5,3,5,1,5,11,6,-1,-1,-1,-1,5,1,11,5,11,6,1,0,11,7,11,4,0,4,11,-1,0,5,9,0,6,5,0,3,6,11,6,3,8,4,7,-1,6,5,9,6,9,11,4,7,9,7,11,9,-1,-1,-1,-1,10,4,9,6,4,10,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,4,10,6,4,9,10,0,8,3,-1,-1,-1,-1,-1,-1,-1,10,0,1,10,6,0,6,4,0,-1,-1,-1,-1,-1,-1,-1,8,3,1,8,1,6,8,6,4,6,1,10,-1,-1,-1,-1,1,4,9,1,2,4,2,6,4,-1,-1,-1,-1,-1,-1,-1,3,0,8,1,2,9,2,4,9,2,6,4,-1,-1,-1,-1,0,2,4,4,2,6,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,8,3,2,8,2,4,4,2,6,-1,-1,-1,-1,-1,-1,-1,10,4,9,10,6,4,11,2,3,-1,-1,-1,-1,-1,-1,-1,0,8,2,2,8,11,4,9,10,4,10,6,-1,-1,-1,-1,3,11,2,0,1,6,0,6,4,6,1,10,-1,-1,-1,-1,6,4,1,6,1,10,4,8,1,2,1,11,8,11,1,-1,9,6,4,9,3,6,9,1,3,11,6,3,-1,-1,-1,-1,8,11,1,8,1,0,11,6,1,9,1,4,6,4,1,-1,3,11,6,3,6,0,0,6,4,-1,-1,-1,-1,-1,-1,-1,6,4,8,11,6,8,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,7,10,6,7,8,10,8,9,10,-1,-1,-1,-1,-1,-1,-1,0,7,3,0,10,7,0,9,10,6,7,10,-1,-1,-1,-1,10,6,7,1,10,7,1,7,8,1,8,0,-1,-1,-1,-1,10,6,7,10,7,1,1,7,3,-1,-1,-1,-1,-1,-1,-1,1,2,6,1,6,8,1,8,9,8,6,7,-1,-1,-1,-1,2,6,9,2,9,1,6,7,9,0,9,3,7,3,9,-1,7,8,0,7,0,6,6,0,2,-1,-1,-1,-1,-1,-1,-1,7,3,2,6,7,2,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,2,3,11,10,6,8,10,8,9,8,6,7,-1,-1,-1,-1,2,0,7,2,7,11,0,9,7,6,7,10,9,10,7,-1,1,8,0,1,7,8,1,10,7,6,7,10,2,3,11,-1,11,2,1,11,1,7,10,6,1,6,7,1,-1,-1,-1,-1,8,9,6,8,6,7,9,1,6,11,6,3,1,3,6,-1,0,9,1,11,6,7,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,7,8,0,7,0,6,3,11,0,11,6,0,-1,-1,-1,-1,7,11,6,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,7,6,11,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,3,0,8,11,7,6,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,0,1,9,11,7,6,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,8,1,9,8,3,1,11,7,6,-1,-1,-1,-1,-1,-1,-1,10,1,2,6,11,7,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,1,2,10,3,0,8,6,11,7,-1,-1,-1,-1,-1,-1,-1,2,9,0,2,10,9,6,11,7,-1,-1,-1,-1,-1,-1,-1,6,11,7,2,10,3,10,8,3,10,9,8,-1,-1,-1,-1,7,2,3,6,2,7,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,7,0,8,7,6,0,6,2,0,-1,-1,-1,-1,-1,-1,-1,2,7,6,2,3,7,0,1,9,-1,-1,-1,-1,-1,-1,-1,1,6,2,1,8,6,1,9,8,8,7,6,-1,-1,-1,-1,10,7,6,10,1,7,1,3,7,-1,-1,-1,-1,-1,-1,-1,10,7,6,1,7,10,1,8,7,1,0,8,-1,-1,-1,-1,0,3,7,0,7,10,0,10,9,6,10,7,-1,-1,-1,-1,7,6,10,7,10,8,8,10,9,-1,-1,-1,-1,-1,-1,-1,6,8,4,11,8,6,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,3,6,11,3,0,6,0,4,6,-1,-1,-1,-1,-1,-1,-1,8,6,11,8,4,6,9,0,1,-1,-1,-1,-1,-1,-1,-1,9,4,6,9,6,3,9,3,1,11,3,6,-1,-1,-1,-1,6,8,4,6,11,8,2,10,1,-1,-1,-1,-1,-1,-1,-1,1,2,10,3,0,11,0,6,11,0,4,6,-1,-1,-1,-1,4,11,8,4,6,11,0,2,9,2,10,9,-1,-1,-1,-1,10,9,3,10,3,2,9,4,3,11,3,6,4,6,3,-1,8,2,3,8,4,2,4,6,2,-1,-1,-1,-1,-1,-1,-1,0,4,2,4,6,2,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,1,9,0,2,3,4,2,4,6,4,3,8,-1,-1,-1,-1,1,9,4,1,4,2,2,4,6,-1,-1,-1,-1,-1,-1,-1,8,1,3,8,6,1,8,4,6,6,10,1,-1,-1,-1,-1,10,1,0,10,0,6,6,0,4,-1,-1,-1,-1,-1,-1,-1,4,6,3,4,3,8,6,10,3,0,3,9,10,9,3,-1,10,9,4,6,10,4,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,4,9,5,7,6,11,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,0,8,3,4,9,5,11,7,6,-1,-1,-1,-1,-1,-1,-1,5,0,1,5,4,0,7,6,11,-1,-1,-1,-1,-1,-1,-1,11,7,6,8,3,4,3,5,4,3,1,5,-1,-1,-1,-1,9,5,4,10,1,2,7,6,11,-1,-1,-1,-1,-1,-1,-1,6,11,7,1,2,10,0,8,3,4,9,5,-1,-1,-1,-1,7,6,11,5,4,10,4,2,10,4,0,2,-1,-1,-1,-1,3,4,8,3,5,4,3,2,5,10,5,2,11,7,6,-1,7,2,3,7,6,2,5,4,9,-1,-1,-1,-1,-1,-1,-1,9,5,4,0,8,6,0,6,2,6,8,7,-1,-1,-1,-1,3,6,2,3,7,6,1,5,0,5,4,0,-1,-1,-1,-1,6,2,8,6,8,7,2,1,8,4,8,5,1,5,8,-1,9,5,4,10,1,6,1,7,6,1,3,7,-1,-1,-1,-1,1,6,10,1,7,6,1,0,7,8,7,0,9,5,4,-1,4,0,10,4,10,5,0,3,10,6,10,7,3,7,10,-1,7,6,10,7,10,8,5,4,10,4,8,10,-1,-1,-1,-1,6,9,5,6,11,9,11,8,9,-1,-1,-1,-1,-1,-1,-1,3,6,11,0,6,3,0,5,6,0,9,5,-1,-1,-1,-1,0,11,8,0,5,11,0,1,5,5,6,11,-1,-1,-1,-1,6,11,3,6,3,5,5,3,1,-1,-1,-1,-1,-1,-1,-1,1,2,10,9,5,11,9,11,8,11,5,6,-1,-1,-1,-1,0,11,3,0,6,11,0,9,6,5,6,9,1,2,10,-1,11,8,5,11,5,6,8,0,5,10,5,2,0,2,5,-1,6,11,3,6,3,5,2,10,3,10,5,3,-1,-1,-1,-1,5,8,9,5,2,8,5,6,2,3,8,2,-1,-1,-1,-1,9,5,6,9,6,0,0,6,2,-1,-1,-1,-1,-1,-1,-1,1,5,8,1,8,0,5,6,8,3,8,2,6,2,8,-1,1,5,6,2,1,6,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,1,3,6,1,6,10,3,8,6,5,6,9,8,9,6,-1,10,1,0,10,0,6,9,5,0,5,6,0,-1,-1,-1,-1,0,3,8,5,6,10,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,10,5,6,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,11,5,10,7,5,11,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,11,5,10,11,7,5,8,3,0,-1,-1,-1,-1,-1,-1,-1,5,11,7,5,10,11,1,9,0,-1,-1,-1,-1,-1,-1,-1,10,7,5,10,11,7,9,8,1,8,3,1,-1,-1,-1,-1,11,1,2,11,7,1,7,5,1,-1,-1,-1,-1,-1,-1,-1,0,8,3,1,2,7,1,7,5,7,2,11,-1,-1,-1,-1,9,7,5,9,2,7,9,0,2,2,11,7,-1,-1,-1,-1,7,5,2,7,2,11,5,9,2,3,2,8,9,8,2,-1,2,5,10,2,3,5,3,7,5,-1,-1,-1,-1,-1,-1,-1,8,2,0,8,5,2,8,7,5,10,2,5,-1,-1,-1,-1,9,0,1,5,10,3,5,3,7,3,10,2,-1,-1,-1,-1,9,8,2,9,2,1,8,7,2,10,2,5,7,5,2,-1,1,3,5,3,7,5,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,0,8,7,0,7,1,1,7,5,-1,-1,-1,-1,-1,-1,-1,9,0,3,9,3,5,5,3,7,-1,-1,-1,-1,-1,-1,-1,9,8,7,5,9,7,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,5,8,4,5,10,8,10,11,8,-1,-1,-1,-1,-1,-1,-1,5,0,4,5,11,0,5,10,11,11,3,0,-1,-1,-1,-1,0,1,9,8,4,10,8,10,11,10,4,5,-1,-1,-1,-1,10,11,4,10,4,5,11,3,4,9,4,1,3,1,4,-1,2,5,1,2,8,5,2,11,8,4,5,8,-1,-1,-1,-1,0,4,11,0,11,3,4,5,11,2,11,1,5,1,11,-1,0,2,5,0,5,9,2,11,5,4,5,8,11,8,5,-1,9,4,5,2,11,3,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,2,5,10,3,5,2,3,4,5,3,8,4,-1,-1,-1,-1,5,10,2,5,2,4,4,2,0,-1,-1,-1,-1,-1,-1,-1,3,10,2,3,5,10,3,8,5,4,5,8,0,1,9,-1,5,10,2,5,2,4,1,9,2,9,4,2,-1,-1,-1,-1,8,4,5,8,5,3,3,5,1,-1,-1,-1,-1,-1,-1,-1,0,4,5,1,0,5,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,8,4,5,8,5,3,9,0,5,0,3,5,-1,-1,-1,-1,9,4,5,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,4,11,7,4,9,11,9,10,11,-1,-1,-1,-1,-1,-1,-1,0,8,3,4,9,7,9,11,7,9,10,11,-1,-1,-1,-1,1,10,11,1,11,4,1,4,0,7,4,11,-1,-1,-1,-1,3,1,4,3,4,8,1,10,4,7,4,11,10,11,4,-1,4,11,7,9,11,4,9,2,11,9,1,2,-1,-1,-1,-1,9,7,4,9,11,7,9,1,11,2,11,1,0,8,3,-1,11,7,4,11,4,2,2,4,0,-1,-1,-1,-1,-1,-1,-1,11,7,4,11,4,2,8,3,4,3,2,4,-1,-1,-1,-1,2,9,10,2,7,9,2,3,7,7,4,9,-1,-1,-1,-1,9,10,7,9,7,4,10,2,7,8,7,0,2,0,7,-1,3,7,10,3,10,2,7,4,10,1,10,0,4,0,10,-1,1,10,2,8,7,4,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,4,9,1,4,1,7,7,1,3,-1,-1,-1,-1,-1,-1,-1,4,9,1,4,1,7,0,8,1,8,7,1,-1,-1,-1,-1,4,0,3,7,4,3,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,4,8,7,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,9,10,8,10,11,8,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,3,0,9,3,9,11,11,9,10,-1,-1,-1,-1,-1,-1,-1,0,1,10,0,10,8,8,10,11,-1,-1,-1,-1,-1,-1,-1,3,1,10,11,3,10,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,1,2,11,1,11,9,9,11,8,-1,-1,-1,-1,-1,-1,-1,3,0,9,3,9,11,1,2,9,2,11,9,-1,-1,-1,-1,0,2,11,8,0,11,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,3,2,11,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,2,3,8,2,8,10,10,8,9,-1,-1,-1,-1,-1,-1,-1,9,10,2,0,9,2,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,2,3,8,2,8,10,0,1,8,1,10,8,-1,-1,-1,-1,1,10,2,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,1,3,8,9,1,8,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,0,9,1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,0,3,8,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1]),ve=1<<20,ye=class{device;sim;voxelRel;aniso;dims;voxel;grid;volBuf;tex;external=!1;pSplat;pConvert;pSplatAniso;bgSplatAniso;pMarch;bgSplat;bgConvert;sampler;iso=.5;mcArgs;mcVerts;pMC;pMCClamp;bgMC;bgMCClamp;pMeshThick;pMeshDepth;bgMeshThick;bgMeshDepth;radiusRel=2.5;constructor(e,t,n,r=1,i=!1){this.device=e,this.sim=t,this.voxelRel=r,this.aniso=i;let a=e;this.voxel=t.d*r,this.dims=t.box.map(e=>Math.ceil(e/this.voxel)+1);let o=this.dims[0]*this.dims[1]*this.dims[2];this.grid=a.createBuffer({label:`densityGrid`,size:o*4,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST}),this.volBuf=a.createBuffer({label:`vol`,size:64,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST}),this.tex=a.createTexture({label:`density`,dimension:`3d`,size:this.dims,format:`rgba16float`,usage:GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.TEXTURE_BINDING}),this.sampler=a.createSampler({magFilter:`linear`,minFilter:`linear`,addressModeU:`clamp-to-edge`,addressModeV:`clamp-to-edge`,addressModeW:`clamp-to-edge`});let s=(e,t)=>a.createComputePipeline({label:e,layout:`auto`,compute:{module:a.createShaderModule({label:e,code:t}),entryPoint:`main`}});this.pSplat=s(`splat`,de),this.pConvert=s(`convert`,pe),this.bgSplat=a.createBindGroup({layout:this.pSplat.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:this.volBuf}},{binding:1,resource:{buffer:t.buffers.pos}},{binding:2,resource:{buffer:this.grid}}]}),i&&(this.pSplatAniso=s(`splatAniso`,fe),this.bgSplatAniso=a.createBindGroup({layout:this.pSplatAniso.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:this.volBuf}},{binding:1,resource:{buffer:t.buffers.aniso}},{binding:2,resource:{buffer:this.grid}}]})),this.bgConvert=a.createBindGroup({layout:this.pConvert.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:this.volBuf}},{binding:1,resource:{buffer:this.grid}},{binding:2,resource:this.tex.createView()}]});let c=a.createShaderModule({label:`march`,code:me});this.pMarch=a.createRenderPipeline({label:`march`,layout:`auto`,vertex:{module:c,entryPoint:`vsTri`},fragment:{module:c,entryPoint:`fsMarch`,targets:[{format:`r32float`},{format:`r16float`}]}}),this.mcVerts=a.createBuffer({label:`mcVerts`,size:ve*32,usage:GPUBufferUsage.STORAGE}),this.mcArgs=a.createBuffer({label:`mcArgs`,size:16,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.INDIRECT|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC}),a.queue.writeBuffer(this.mcArgs,0,new Uint32Array([0,1,0,0]));let l=a.createBuffer({label:`mcTriTable`,size:_e.byteLength,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST});a.queue.writeBuffer(l,0,_e);let u=a.createShaderModule({label:`marchingCubes`,code:he});this.pMC=a.createComputePipeline({label:`marchingCubes`,layout:`auto`,compute:{module:u,entryPoint:`main`}}),this.pMCClamp=a.createComputePipeline({label:`mcClamp`,layout:`auto`,compute:{module:u,entryPoint:`clampCount`}}),this.bgMC=a.createBindGroup({layout:this.pMC.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:this.volBuf}},{binding:1,resource:this.tex.createView()},{binding:2,resource:{buffer:l}},{binding:3,resource:{buffer:this.mcVerts}},{binding:4,resource:{buffer:this.mcArgs}}]}),this.bgMCClamp=a.createBindGroup({layout:this.pMCClamp.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:this.volBuf}},{binding:4,resource:{buffer:this.mcArgs}}]});let d=a.createShaderModule({label:`mesh`,code:ge});this.pMeshThick=a.createRenderPipeline({label:`meshThickness`,layout:`auto`,vertex:{module:d,entryPoint:`vsMesh`},fragment:{module:d,entryPoint:`fsMeshThick`,targets:[{format:`r16float`,blend:{color:{srcFactor:`one`,dstFactor:`one`},alpha:{srcFactor:`one`,dstFactor:`one`}}}]},primitive:{cullMode:`none`},depthStencil:{format:`depth32float`,depthWriteEnabled:!1,depthCompare:`less`}}),this.pMeshDepth=a.createRenderPipeline({label:`meshDepth`,layout:`auto`,vertex:{module:d,entryPoint:`vsMesh`},fragment:{module:d,entryPoint:`fsMeshDepth`,targets:[{format:`r32float`},{format:`rgba16float`}]},primitive:{cullMode:`none`},depthStencil:{format:`depth32float`,depthWriteEnabled:!0,depthCompare:`less`}});let f=e=>a.createBindGroup({layout:e.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:n}},{binding:1,resource:{buffer:this.mcVerts}}]});this.bgMeshThick=f(this.pMeshThick),this.bgMeshDepth=f(this.pMeshDepth),this.writeParams()}writeParams(){let e=this.radiusRel*this.sim.d,t=1/(.6383*(e/this.sim.d)**3),n=new ArrayBuffer(64),r=new Uint32Array(n),i=new Float32Array(n);r.set(this.dims,0),r[3]=this.sim.n,i[4]=this.voxel,i[5]=e,i[6]=t,i[7]=this.iso,i[8]=.5*this.voxel,i[9]=Math.ceil(600/this.voxelRel),i[10]=ve,i.set(this.sim.box,12),this.device.queue.writeBuffer(this.volBuf,0,n)}marchBindGroup(e,t){return this.device.createBindGroup({layout:this.pMarch.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:e}},{binding:1,resource:{buffer:this.volBuf}},{binding:2,resource:this.tex.createView()},{binding:3,resource:this.sampler},{binding:4,resource:t.createView()}]})}encodeMesh(e,t){e.clearBuffer(this.mcArgs,0,4);let n=e.beginComputePass(t?{timestampWrites:t}:{});n.setPipeline(this.pMC),n.setBindGroup(0,this.bgMC),n.dispatchWorkgroups(Math.ceil((this.dims[0]+1)/4),Math.ceil((this.dims[1]+1)/4),Math.ceil((this.dims[2]+1)/4)),n.setPipeline(this.pMCClamp),n.setBindGroup(0,this.bgMCClamp),n.dispatchWorkgroups(1),n.end()}encodeGrid(e,t){if(this.external)return;e.clearBuffer(this.grid);let n=e.beginComputePass(t?{timestampWrites:t}:{});this.aniso?(this.sim.encodeAniso(n),n.setPipeline(this.pSplatAniso),n.setBindGroup(0,this.bgSplatAniso)):(n.setPipeline(this.pSplat),n.setBindGroup(0,this.bgSplat)),n.dispatchWorkgroups(Math.ceil(this.sim.n/64)),n.setPipeline(this.pConvert),n.setBindGroup(0,this.bgConvert),n.dispatchWorkgroups(Math.ceil(this.dims[0]/4),Math.ceil(this.dims[1]/4),Math.ceil(this.dims[2]/4)),n.end()}},be=`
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
fn hasCross(c: vec2i, k: u32) -> bool { return filledC(c, k) != filledC(c, k + 1u); }`,xe=`${N}
${be}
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
}`,Se=`${N}
${be}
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
@fragment fn fsMesh(in: MV) -> MO { return MO(in.vz, vec4f(normalize(in.n), 1.0)); }`,Ce=class{device;camBuf;cellPx720=4;iterations=3;jumpRel=4;silhouette=!0;silIterations=4;silWeight=.5;gw=0;gh=0;uX;uY;pInit;pSmooth;pNormals;pSilInit;pSilSmooth;silA;silB;pMesh;zA;zB;n;bg;cell=4;constructor(e,t){this.device=e,this.camBuf=t;let n=e,r=()=>n.createBuffer({size:32,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});this.uX=r(),this.uY=r();let i=n.createShaderModule({label:`ssmCompute`,code:xe}),a=e=>n.createComputePipeline({label:`ssm.`+e,layout:`auto`,compute:{module:i,entryPoint:e}});this.pInit=a(`init`),this.pSmooth=a(`smoothNodes`),this.pNormals=a(`normals`),this.pSilInit=a(`silInit`),this.pSilSmooth=a(`silSmooth`);let o=n.createShaderModule({label:`ssmMesh`,code:Se});this.pMesh=n.createRenderPipeline({label:`ssmMesh`,layout:`auto`,vertex:{module:o,entryPoint:`vsMesh`},fragment:{module:o,entryPoint:`fsMesh`,targets:[{format:`r32float`},{format:`rgba16float`}]},primitive:{cullMode:`none`}})}resize(e,t,n){let r=this.device;this.cell=Math.max(2,Math.round(this.cellPx720*t/720)),this.gw=Math.ceil(e/this.cell)+1,this.gh=Math.ceil(t/this.cell)+1;for(let e of[this.zA,this.zB,this.n,this.silA,this.silB])e?.destroy();let i=this.gw*this.gh,a=e=>r.createBuffer({size:e,usage:GPUBufferUsage.STORAGE});this.zA=a(i*4),this.zB=a(i*4),this.n=a(i*16),this.silA=a(i*16),this.silB=a(i*16);let o={binding:0,resource:{buffer:this.camBuf}},s=(e,t)=>r.createBindGroup({layout:e.getBindGroupLayout(0),entries:t}),c=e=>({binding:1,resource:{buffer:e}}),l=(e,t)=>({binding:e,resource:{buffer:t}});this.bg={init:s(this.pInit,[c(this.uX),{binding:2,resource:n.createView()},l(4,this.zA)]),x:s(this.pSmooth,[c(this.uX),l(3,this.zA),l(4,this.zB)]),y:s(this.pSmooth,[c(this.uY),l(3,this.zB),l(4,this.zA)]),normals:s(this.pNormals,[o,c(this.uX),l(3,this.zA),l(5,this.n)]),mesh:s(this.pMesh,[o,c(this.uX),l(2,this.zA),l(3,this.n),l(4,this.silA)]),silInit:s(this.pSilInit,[c(this.uX),{binding:2,resource:n.createView()},l(3,this.zA),l(6,this.silA)]),silAB:s(this.pSilSmooth,[c(this.uX),l(3,this.zA),l(7,this.silA),l(6,this.silB)]),silBA:s(this.pSilSmooth,[c(this.uX),l(3,this.zA),l(7,this.silB),l(6,this.silA)])}}writeParams(e){let t=(t,n)=>{let r=new ArrayBuffer(32),i=new Uint32Array(r),a=new Float32Array(r),o=new Int32Array(r);return i[0]=this.gw,i[1]=this.gh,a[2]=this.cell,a[3]=this.jumpRel*e,o[4]=t,o[5]=n,a[6]=+!!this.silhouette,a[7]=this.silWeight,r};this.device.queue.writeBuffer(this.uX,0,t(1,0)),this.device.queue.writeBuffer(this.uY,0,t(0,1))}encodeNodes(e,t){let n=this.bg,r=Math.ceil(this.gw/8),i=Math.ceil(this.gh/8),a=e.beginComputePass(t?{timestampWrites:t}:{});a.setPipeline(this.pInit),a.setBindGroup(0,n.init),a.dispatchWorkgroups(r,i),a.setPipeline(this.pSmooth);for(let e=0;e<this.iterations;e++)a.setBindGroup(0,n.x),a.dispatchWorkgroups(r,i),a.setBindGroup(0,n.y),a.dispatchWorkgroups(r,i);if(a.setPipeline(this.pNormals),a.setBindGroup(0,n.normals),a.dispatchWorkgroups(r,i),this.silhouette){a.setPipeline(this.pSilInit),a.setBindGroup(0,n.silInit),a.dispatchWorkgroups(r,i),a.setPipeline(this.pSilSmooth);for(let e=0;e<Math.ceil(this.silIterations/2);e++)a.setBindGroup(0,n.silAB),a.dispatchWorkgroups(r,i),a.setBindGroup(0,n.silBA),a.dispatchWorkgroups(r,i)}a.end()}drawMesh(e){e.setPipeline(this.pMesh),e.setBindGroup(0,this.bg.mesh),e.draw((this.gw-1)*(this.gh-1)*12)}},we=(e,t)=>[e[0]-t[0],e[1]-t[1],e[2]-t[2]],W=(e,t)=>[e[0]+t[0],e[1]+t[1],e[2]+t[2]],G=(e,t)=>[e[0]*t,e[1]*t,e[2]*t],K=(e,t)=>e[0]*t[0]+e[1]*t[1]+e[2]*t[2],Te=(e,t)=>[e[1]*t[2]-e[2]*t[1],e[2]*t[0]-e[0]*t[2],e[0]*t[1]-e[1]*t[0]],q=e=>G(e,1/Math.hypot(e[0],e[1],e[2]));function Ee(e,t,n,r){let i=1/Math.tan(e/2),a=1/(n-r),o=new Float32Array(16);return o[0]=i/t,o[5]=i,o[10]=r*a,o[11]=-1,o[14]=r*n*a,o}function De(e,t,n=[0,1,0]){let r=q(we(e,t)),i=q(Te(n,r)),a=Te(r,i);return{x:i,y:a,z:r,view:new Float32Array([i[0],a[0],r[0],0,i[1],a[1],r[1],0,i[2],a[2],r[2],0,-K(i,e),-K(a,e),-K(r,e),1]),invView:new Float32Array([i[0],i[1],i[2],0,a[0],a[1],a[2],0,r[0],r[1],r[2],0,e[0],e[1],e[2],1])}}function Oe(e,t){return[e[0]*t[0]+e[4]*t[1]+e[8]*t[2],e[1]*t[0]+e[5]*t[1]+e[9]*t[2],e[2]*t[0]+e[6]*t[1]+e[10]*t[2]]}var ke=class{device;ctx;sim;camBuf;camData=new Float32Array(92);dirX;dirY;dirXFull;pScene;pThick;pDepth;pSmooth;pSmooth2D;pBil2D;bilateral2D=!1;cfEdgeK=3;pBlurThick;pCurv;pDown;pUp;pShade;pSpray;bgSpray;pFoam;bgFoam;vol;finalDepth;focal=[1,1];invView=new Float32Array(16);filterCapped=!1;anisoSprites=!1;anisoScale=1;pAnisoDepth;bgAnisoDepth;ssm;caustics;bgMarch;bgScene;bgThick;bgDepth;tex;bgSmooth;bgCurv;cfRun=0;cfPerParticle=!1;cfEdge=1;bgShade;width=0;height=0;constructor(e,t,n,r){this.device=e,this.ctx=t,this.sim=r;let i=e;this.camBuf=i.createBuffer({label:`cam`,size:368,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});let a=(e,t,n=0)=>{let r=i.createBuffer({size:16,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});return i.queue.writeBuffer(r,0,new Float32Array([e,t,n,0])),r};this.dirX=a(1,0),this.dirY=a(0,1),this.dirXFull=a(1,0,1);let o=(e,t)=>i.createShaderModule({label:e,code:t}),s=o(`scene`,ae),c=o(`particle`,P),l=o(`smooth`,F),u=o(`shade`,oe),d=o(`curvature`,I),f=(e,t)=>({format:`depth32float`,depthWriteEnabled:e,depthCompare:t});this.pScene=i.createRenderPipeline({label:`scene`,layout:`auto`,vertex:{module:s,entryPoint:`vsTri`},fragment:{module:s,entryPoint:`fsScene`,targets:[{format:`rgba8unorm`}]},depthStencil:f(!0,`always`)}),this.pThick=i.createRenderPipeline({label:`thickness`,layout:`auto`,vertex:{module:c,entryPoint:`vsParticle`},fragment:{module:c,entryPoint:`fsThickness`,targets:[{format:`r16float`,blend:{color:{srcFactor:`one`,dstFactor:`one`},alpha:{srcFactor:`one`,dstFactor:`one`}}}]},depthStencil:f(!1,`less`)}),this.pDepth=i.createRenderPipeline({label:`sphereDepth`,layout:`auto`,vertex:{module:c,entryPoint:`vsParticle`},fragment:{module:c,entryPoint:`fsDepth`,targets:[{format:`r32float`}]},depthStencil:f(!0,`less`)}),this.pSmooth=i.createRenderPipeline({label:`smooth`,layout:`auto`,vertex:{module:l,entryPoint:`vsTri`},fragment:{module:l,entryPoint:`fsSmooth`,targets:[{format:`r32float`}]}}),this.pSmooth2D=i.createRenderPipeline({label:`smooth2D`,layout:`auto`,vertex:{module:l,entryPoint:`vsTri`},fragment:{module:l,entryPoint:`fsSmooth2D`,targets:[{format:`r32float`}]}}),this.pBil2D=i.createRenderPipeline({label:`bilateral2D`,layout:`auto`,vertex:{module:l,entryPoint:`vsTri`},fragment:{module:l,entryPoint:`fsBilateral2D`,targets:[{format:`r32float`}]}}),this.pBlurThick=i.createRenderPipeline({label:`blurThickness`,layout:`auto`,vertex:{module:l,entryPoint:`vsTri`},fragment:{module:l,entryPoint:`fsBlurThick`,targets:[{format:`r16float`}]}});let p=(e,t)=>i.createRenderPipeline({label:e,layout:`auto`,vertex:{module:d,entryPoint:`vsTri`},fragment:{module:d,entryPoint:t,targets:[{format:`r32float`}]}});this.pCurv=p(`curvatureFlow`,`fsCurvature`),this.pDown=p(`curvatureDown`,`fsDown`),this.pUp=p(`curvatureUp`,`fsUp`),this.pShade=i.createRenderPipeline({label:`shade`,layout:`auto`,vertex:{module:u,entryPoint:`vsTri`},fragment:{module:u,entryPoint:`fsShade`,targets:[{format:n}]}}),this.pSpray=i.createRenderPipeline({label:`spray`,layout:`auto`,vertex:{module:c,entryPoint:`vsSpray`},fragment:{module:c,entryPoint:`fsSpray`,targets:[{format:n,blend:{color:{srcFactor:`src-alpha`,dstFactor:`one-minus-src-alpha`},alpha:{srcFactor:`one`,dstFactor:`one-minus-src-alpha`}}}]}}),this.pFoam=i.createRenderPipeline({label:`foam`,layout:`auto`,vertex:{module:c,entryPoint:`vsFoam`},fragment:{module:c,entryPoint:`fsFoam`,targets:[{format:n,blend:{color:{srcFactor:`src-alpha`,dstFactor:`one-minus-src-alpha`},alpha:{srcFactor:`one`,dstFactor:`one-minus-src-alpha`}}}]}}),this.vol=new ye(i,r,this.camBuf),this.ssm=new Ce(i,this.camBuf),this.caustics=new H(i,r,[.4,.8,.35]);let m={binding:0,resource:{buffer:this.camBuf}},h={binding:1,resource:{buffer:r.buffers.pos}};this.bgScene=i.createBindGroup({layout:this.pScene.getBindGroupLayout(0),entries:[m,{binding:1,resource:this.caustics.map.createView()},{binding:2,resource:i.createSampler({magFilter:`linear`,minFilter:`linear`})}]}),this.bgThick=i.createBindGroup({layout:this.pThick.getBindGroupLayout(0),entries:[m,h]}),this.bgDepth=i.createBindGroup({layout:this.pDepth.getBindGroupLayout(0),entries:[m,h]})}rebuildVolume(e,t=!1){let n=this.vol;this.vol=new ye(this.device,this.sim,this.camBuf,e,t),this.vol.radiusRel=n.radiusRel,this.vol.iso=n.iso,this.vol.writeParams(),this.tex&&(this.bgMarch=this.vol.marchBindGroup(this.camBuf,this.tex.depth))}resize(e,t){if(e===this.width&&t===this.height)return;if(this.width=e,this.height=t,this.tex)for(let e of Object.values(this.tex))e.destroy();let n=(n,r,i=[e,t])=>this.device.createTexture({label:n,size:i,format:r,usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_SRC}),r=[Math.ceil(e/2),Math.ceil(t/2)];this.tex={scene:n(`scene`,`rgba8unorm`),depth:n(`depth`,`depth32float`),raw:n(`rawDepth`,`r32float`),a:n(`smoothA`,`r32float`),b:n(`smoothB`,`r32float`),thick:n(`thickness`,`r16float`),thickHA:n(`thicknessHalfA`,`r16float`,r),thickHB:n(`thicknessHalfB`,`r16float`,r),ha:n(`curvHalfA`,`r32float`,r),hb:n(`curvHalfB`,`r32float`,r),normal:n(`meshNormals`,`rgba16float`)};let i=this.device,a={binding:0,resource:{buffer:this.camBuf}},o=(e,t,n=this.pSmooth)=>i.createBindGroup({layout:n.getBindGroupLayout(0),entries:[a,{binding:1,resource:e.createView()},{binding:2,resource:{buffer:t}}]});this.bgSmooth={rawX:o(this.tex.raw,this.dirX),aY:o(this.tex.a,this.dirY),bX:o(this.tex.b,this.dirX),b2D:i.createBindGroup({layout:this.pSmooth2D.getBindGroupLayout(0),entries:[a,{binding:1,resource:this.tex.b.createView()}]}),bil2D:[this.tex.raw,this.tex.a,this.tex.b].map(e=>i.createBindGroup({layout:this.pBil2D.getBindGroupLayout(0),entries:[a,{binding:1,resource:e.createView()}]})),thickX:o(this.tex.thick,this.dirXFull,this.pBlurThick),thickY:o(this.tex.thickHA,this.dirY,this.pBlurThick)};let s=(e,t,n)=>i.createBindGroup({layout:e.getBindGroupLayout(0),entries:[a,{binding:1,resource:t.createView()},...n?[{binding:2,resource:n.createView()}]:[]]});this.bgCurv={ha:s(this.pCurv,this.tex.ha),hb:s(this.pCurv,this.tex.hb),down:i.createBindGroup({layout:this.pDown.getBindGroupLayout(0),entries:[{binding:1,resource:this.tex.raw.createView()}]}),upA:s(this.pUp,this.tex.ha,this.tex.raw),upB:s(this.pUp,this.tex.hb,this.tex.raw)};let c=(e,t)=>i.createBindGroup({layout:this.pShade.getBindGroupLayout(0),entries:[a,{binding:1,resource:e.createView()},{binding:2,resource:this.tex.raw.createView()},{binding:3,resource:t.createView()},{binding:4,resource:this.tex.scene.createView()},{binding:5,resource:this.tex.normal.createView()}]}),l=e=>({smooth:c(this.tex.b,e),smoothA:c(this.tex.a,e),raw:c(this.tex.raw,e)});this.bgShade={full:l(this.tex.thick),blurred:l(this.tex.thickHB)},this.bgMarch=this.vol.marchBindGroup(this.camBuf,this.tex.depth),this.ssm.resize(e,t,this.tex.raw),this.bgSpray=i.createBindGroup({layout:this.pSpray.getBindGroupLayout(0),entries:[a,{binding:1,resource:{buffer:this.sim.buffers.pos}},{binding:2,resource:this.tex.depth.createView()},{binding:3,resource:this.tex.raw.createView()}]}),this.bgFoam=i.createBindGroup({layout:this.pFoam.getBindGroupLayout(0),entries:[a,{binding:1,resource:{buffer:this.sim.buffers.pos}},{binding:2,resource:this.tex.depth.createView()},{binding:3,resource:this.tex.raw.createView()},{binding:4,resource:{buffer:this.sim.buffers.foam}}]})}updateCamera(e,t){let n=this.camData,r=this.sim,i=t.radiusRel*r.d;n.set(e.view,0),n.set(e.proj,16),n.set(e.invView,32),n.set(e.eye,48),n[51]=i,n.set(r.box,52),n[55]=t.mode;let a=q([.4,.8,.35]);n.set(a,56),n[59]=1,n.set([4.5*t.absorbScale,1.6*t.absorbScale,.9*t.absorbScale],60),n[63]=.06*this.height,n.set([this.width,this.height],64),n.set(e.focal,66),this.focal=e.focal,this.invView=e.invView,n[68]=t.filterRadiusRel*i,n[69]=1/(2*i),n[70]=this.filterCapped?-24:24,n[71]=t.filterMode,n.set(q(Oe(e.view,a)),72),n[75]=e.dist,n[76]=t.nrfThresholdRel*i,n[77]=t.nrfClampRel*i,n[78]=t.thickBlurPx*this.height/720,n[79]=t.sprayDensity,n[80]=+(t.surface>=2),n.set(r.obstacle,84),n[88]=this.cfEdge,n[89]=this.cfEdgeK,n[81]=+!!t.caustics,n[82]=+!!t.foam,n[83]=this.anisoScale,this.device.queue.writeBuffer(this.camBuf,0,n),t.surface===3&&this.ssm.writeParams(i)}encode(e,t,n,r){let i=this.tex,a=(t,i,a=!1,o=!1)=>(r?t.timestampWrites=r.slot(i):n&&(a||o)&&(t.timestampWrites=a?{querySet:n.querySet,beginningOfPassWriteIndex:n.begin}:{querySet:n.querySet,endOfPassWriteIndex:n.end}),e.beginRenderPass(t)),o=(e,t=[0,0,0,0])=>({view:e,loadOp:`clear`,storeOp:`store`,clearValue:t}),s=e=>({view:i.depth.createView(),depthLoadOp:e?`load`:`clear`,depthClearValue:1,depthStoreOp:`store`}),c=this.sim.n;t.caustics&&(this.caustics.writeParams(t.radiusRel*this.sim.d,t.sprayDensity),this.caustics.encode(e,t.caustics,r?r.slot(`r.caustics`):void 0,!r&&n?{querySet:n.querySet,beginningOfPassWriteIndex:n.begin}:void 0));let l=a({colorAttachments:[o(i.scene.createView())],depthStencilAttachment:s(!1)},`r.scene`,!t.caustics);l.setPipeline(this.pScene),l.setBindGroup(0,this.bgScene),l.draw(3),l.end();let u=t.surface===1||t.surface===2;if(t.surface===2)this.vol.encodeGrid(e,r?r.slot(`r.grid`):void 0),this.vol.encodeMesh(e,r?r.slot(`r.mc`):void 0),l=a({colorAttachments:[o(i.thick.createView())],depthStencilAttachment:s(!0)},`r.thick`),l.setPipeline(this.vol.pMeshThick),l.setBindGroup(0,this.vol.bgMeshThick),l.drawIndirect(this.vol.mcArgs,0),l.end(),l=a({colorAttachments:[o(i.raw.createView()),o(i.normal.createView())],depthStencilAttachment:s(!0)},`r.depth`),l.setPipeline(this.vol.pMeshDepth),l.setBindGroup(0,this.vol.bgMeshDepth),l.drawIndirect(this.vol.mcArgs,0),l.end();else if(u)this.vol.encodeGrid(e,r?r.slot(`r.grid`):void 0),l=a({colorAttachments:[o(i.raw.createView()),o(i.thick.createView())]},`r.march`),l.setPipeline(this.vol.pMarch),l.setBindGroup(0,this.bgMarch),l.draw(3),l.end();else if(l=a({colorAttachments:[o(i.thick.createView())],depthStencilAttachment:s(!0)},`r.thick`),l.setPipeline(this.pThick),l.setBindGroup(0,this.bgThick),l.draw(6,c),l.end(),this.anisoSprites){if(!this.pAnisoDepth){let e=this.device.createShaderModule({label:`anisoSprite`,code:L});this.pAnisoDepth=this.device.createRenderPipeline({label:`anisoDepth`,layout:`auto`,vertex:{module:e,entryPoint:`vsAniso`},fragment:{module:e,entryPoint:`fsAnisoDepth`,targets:[{format:`r32float`}]},depthStencil:{format:`depth32float`,depthWriteEnabled:!0,depthCompare:`less`}}),this.bgAnisoDepth=this.device.createBindGroup({layout:this.pAnisoDepth.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:this.camBuf}},{binding:1,resource:{buffer:this.sim.buffers.pos}},{binding:2,resource:{buffer:this.sim.buffers.aniso}}]})}let t=e.beginComputePass(r?{timestampWrites:r.slot(`r.aniso`)}:{});this.sim.encodeAniso(t),t.end(),l=a({colorAttachments:[o(i.raw.createView())],depthStencilAttachment:s(!0)},`r.depth`),l.setPipeline(this.pAnisoDepth),l.setBindGroup(0,this.bgAnisoDepth),l.draw(6,c),l.end()}else l=a({colorAttachments:[o(i.raw.createView())],depthStencilAttachment:s(!0)},`r.depth`),l.setPipeline(this.pDepth),l.setBindGroup(0,this.bgDepth),l.draw(6,c),l.end();let d=(e,t,n=this.pSmooth,r=`r.smooth`)=>{let i=a({colorAttachments:[o(e.createView())]},r);i.setPipeline(n),i.setBindGroup(0,t),i.draw(3),i.end()},f=t.thickBlurPx>0;f&&(d(i.thickHA,this.bgSmooth.thickX,this.pBlurThick,`r.thickBlur`),d(i.thickHB,this.bgSmooth.thickY,this.pBlurThick,`r.thickBlur`));let p=!1,m=!1;if(!u){if(t.surface===3){this.ssm.encodeNodes(e,r?r.slot(`r.ssm`):void 0);let t=a({colorAttachments:[o(i.a.createView()),o(i.normal.createView())]},`r.ssmMesh`);this.ssm.drawMesh(t),t.end(),p=!0,m=!0}else if(t.filterMode===2){let e=Math.ceil(this.height/2),n=this.camData[51]*this.focal[1]*e/(2*this.camData[75]),r=this.cfPerParticle?(n/2.17)**2:(e/400)**2,s=Math.min(400,Math.round(Math.max(0,t.cfIterations)*r));this.cfRun=s;let c=(e,t,n)=>{let r=a({colorAttachments:[o(e.createView())]},`r.smooth`);r.setPipeline(t),r.setBindGroup(0,n),r.draw(3),r.end()};c(i.ha,this.pDown,this.bgCurv.down);for(let e=0;e<s;e++)e%2==0?c(i.hb,this.pCurv,this.bgCurv.ha):c(i.ha,this.pCurv,this.bgCurv.hb);c(i.b,this.pUp,s%2==0?this.bgCurv.upA:this.bgCurv.upB),p=!0}else if(t.filterMode===0&&this.bilateral2D){for(let e=0;e<t.iterations;e++)d(e%2==0?i.a:i.b,this.bgSmooth.bil2D[e===0?0:e%2==0?2:1],this.pBil2D,`r.bilateral2D`);p=t.iterations>0,m=t.iterations%2==1}else{for(let e=0;e<t.iterations;e++)d(i.a,e===0?this.bgSmooth.rawX:this.bgSmooth.bX),d(i.b,this.bgSmooth.aY);p=t.iterations>0,t.filterMode===1&&p&&(d(i.a,this.bgSmooth.b2D,this.pSmooth2D,`r.smooth2D`),m=!0)}}l=a({colorAttachments:[o(this.ctx.getCurrentTexture().createView(),[0,0,0,1])]},`r.shade`,!1,!0);let h=f?this.bgShade.blurred:this.bgShade.full;l.setPipeline(this.pShade),l.setBindGroup(0,m?h.smoothA:p?h.smooth:h.raw),l.draw(3),this.finalDepth=m?i.a:p?i.b:i.raw,t.mode===0&&t.foam&&!u&&this.sim.buffers.foam&&(l.setPipeline(this.pFoam),l.setBindGroup(0,this.bgFoam),l.draw(6,c)),t.mode===0&&t.sprayDensity>0&&(l.setPipeline(this.pSpray),l.setBindGroup(0,this.bgSpray),l.draw(6,c)),l.end()}},Ae=class{capacity;qs;resolveBuf;readBuf;labels=[];copiedLabels=null;busy=!1;last={};constructor(e,t=512){this.capacity=t,this.qs=e.createQuerySet({type:`timestamp`,count:t*2}),this.resolveBuf=e.createBuffer({size:t*16,usage:GPUBufferUsage.QUERY_RESOLVE|GPUBufferUsage.COPY_SRC}),this.readBuf=e.createBuffer({size:t*16,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ})}beginFrame(){this.labels=[]}slot(e){let t=this.labels.length;if(!(t>=this.capacity))return this.labels.push(e),{querySet:this.qs,beginningOfPassWriteIndex:2*t,endOfPassWriteIndex:2*t+1}}resolve(e){let t=this.labels.length;!t||this.busy?this.copiedLabels=null:(e.resolveQuerySet(this.qs,0,2*t,this.resolveBuf,0),e.copyBufferToBuffer(this.resolveBuf,0,this.readBuf,0,t*16),this.copiedLabels=this.labels)}async read(){let e=this.copiedLabels;if(!e)return!1;this.copiedLabels=null,this.busy=!0,await this.readBuf.mapAsync(GPUMapMode.READ,0,e.length*16);let t=new BigUint64Array(this.readBuf.getMappedRange(0,e.length*16)),n={};return e.forEach((e,r)=>{let i=t[2*r],a=t[2*r+1];n[e]=(n[e]??0)+(a>i?Number(a-i)/1e6:0)}),this.readBuf.unmap(),this.busy=!1,this.last=n,!0}},je=[`Final image`,`Raw sphere depth`,`Smoothed depth`,`Normals (smoothed)`,`Thickness`,`Background only`,`Normals (raw)`];function Me(e){let t=new URLSearchParams(location.search),n=(e,n,r)=>{String(n)===String(r)?t.delete(e):t.set(e,String(n)),history.replaceState(null,``,t.size?`?${t}`:location.pathname)},r=(e,n)=>{n===null?t.delete(e):t.set(e,n),location.search=t.toString()},i=e.grid?`grid`:e.apic?`apic`:e.mpm?`mpm`:`pbf`,a=e.settings,o=[],s=J(`div`,`panel`);s.id=`panel`;let c=J(`div`,`head`);c.append(J(`b`,``,`Fluid`));let l=J(`button`,`icon`,`–`);l.title=`Hide panel (h)`,c.append(l);let u=J(`div`,`body`);s.append(c,u),document.body.append(s);let d=e=>{s.classList.toggle(`collapsed`,e),l.textContent=e?`+`:`–`,localStorage.setItem(`pf.collapsed`,e?`1`:`0`)};l.onclick=()=>d(!s.classList.contains(`collapsed`)),d(localStorage.getItem(`pf.collapsed`)===`1`||localStorage.getItem(`pf.collapsed`)===null&&innerWidth<700),addEventListener(`keydown`,e=>{e.key===`h`&&!(e.target instanceof HTMLInputElement)&&d(!s.classList.contains(`collapsed`))});let f=(e,t,n,r,i,a)=>{let s=J(`label`,`row`);s.append(J(`span`,``,t));let c=document.createElement(`select`);for(let[e,t]of n)c.append(new Option(t,e));return c.value=r(),c.onchange=()=>{i(c.value),c.blur()},s.append(c),a&&(s.title=a),e.append(s),o.push(()=>{document.activeElement!==c&&(c.value=r())}),s};if(f(u,`Simulation`,[[`pbf`,`PBF (particles)`],[`apic`,`APIC (hybrid)`],[`mpm`,`MLS-MPM (hybrid)`],[`grid`,`Level set (grid)`]],()=>i,e=>r(`sim`,e===`pbf`?null:e),`PBF: position-based particles. APIC: particles with a pressure grid (fastest here). MLS-MPM: material point method. Level set: grid-only liquid, no particles.`),i!==`grid`&&f(u,`Scene`,[[`dam`,`Dam break`],[`obstacle`,`Dam break + ball`],[`drop`,`Drop into pool`],[`fountain`,`Fountain`]],()=>t.get(`scene`)??`dam`,e=>r(`scene`,e===`dam`?null:e),`Ball and fountain act on PBF only; APIC and MLS-MPM take the starting water but not the fixtures.`),i!==`grid`){let e=t.get(`n`)??`65536`;f(u,`Particles`,[[`16384`,`16 k`],[`32768`,`32 k`],[`65536`,`64 k`],[`131072`,`128 k`]],()=>e,e=>r(`n`,e===`65536`?null:e))}f(u,`Surface`,i===`grid`?[[`2`,`Marching cubes`],[`1`,`Ray-marched`]]:[[`3`,`Screen-space mesh`],[`0`,`Screen-space filter`],[`2`,`Marching cubes`],[`1`,`Ray-marched`]],()=>String(a.surface),e=>{a.surface=Number(e),n(`surf`,e,i===`grid`?2:3)},`Screen-space methods work on the pixels of the image; marching cubes and ray marching on a 3D grid over the whole tank.`);let p=J(`div`,`buttons`),m=J(`button`,``,``);m.onclick=()=>{e.setPaused(!e.paused()),m.blur()};let h=J(`button`,``,`Reset`);if(h.onclick=()=>{e.reset(),h.blur()},h.title=`Restart the scene (r)`,p.append(m,h),u.append(p),o.push(()=>{m.textContent=e.paused()?`▶ Play`:`❚❚ Pause`,m.title=`Pause / play (space)`}),u.append(J(`div`,`hint`,`Drag: orbit · Shift-drag: stir · Wheel: zoom · WASD/arrows: tilt · R reset · Space pause · G surface · H panel`)),t.get(`ui`)!==`simple`){let r=document.createElement(`details`);r.open=localStorage.getItem(`pf.advanced`)===`1`,r.ontoggle=()=>localStorage.setItem(`pf.advanced`,r.open?`1`:`0`),r.append(J(`summary`,``,`Advanced`)),u.append(r);let s=(e,t,r,i,a,s,c,l,u,d=e=>String(+e.toFixed(3)),f)=>{let p=J(`label`,`row slider`),m=J(`span`,``,t),h=J(`span`,`val`,``),g=document.createElement(`input`);g.type=`range`,g.min=String(r),g.max=String(i),g.step=String(a),g.oninput=()=>{let e=Number(g.value);c(e),h.textContent=d(e),n(l,e,u)},g.onchange=()=>g.blur(),p.append(m,g,h),f&&(p.title=f),e.append(p);let _=()=>{document.activeElement!==g&&(g.value=String(s())),h.textContent=d(s())};return _(),o.push(_),p},c=e=>{let t=J(`div`,`group`);return t.append(J(`div`,`gtitle`,e)),r.append(t),t},l=c(`Look`);f(l,`View`,je.map((e,t)=>[String(t),e]),()=>String(a.mode),e=>{a.mode=Number(e),n(`view`,e,0)},`Intermediate buffers of the screen-space pipeline (keys 0–6).`),f(l,`Caustics`,[[`1`,`Caustic mesh`],[`2`,`Photon splats`],[`0`,`Off`]],()=>String(a.caustics),e=>{a.caustics=Number(e),n(`caus`,e,1)},`Light focused by the water onto the tank floor.`),f(l,`Foam`,[[`1`,`On`],[`0`,`Off`]],()=>String(a.foam),e=>{a.foam=Number(e),n(`foam`,e,1)},`White water where fast flow traps air (PBF only); fades over a few seconds.`);let d=J(`div`,``);l.append(d),f(d,`Filter`,[[`0`,`Bilateral`],[`1`,`Narrow-range`],[`2`,`Curvature flow`]],()=>String(a.filterMode),e=>{a.filterMode=Number(e),n(`filter`,e,1)},`How the screen-space depth is smoothed (key f).`);let p=s(d,`Smoothing`,0,6,1,()=>a.iterations,e=>{a.iterations=e},`smooth`,2,String,`Filter passes (keys [ ]).`),m=s(d,`Smoothing`,0,200,10,()=>a.cfIterations,e=>{a.cfIterations=e},`cf`,40,String,`Curvature-flow iterations (keys [ ]).`);s(d,`Particle size`,.4,1,.05,()=>a.radiusRel,e=>{a.radiusRel=e},`r`,.6,e=>e.toFixed(2),`Sphere radius in particle spacings.`),s(d,`Spray`,0,.6,.05,()=>a.sprayDensity,e=>{a.sprayDensity=e},`sp`,.3,e=>e?e.toFixed(2):`off`,`Particles below this density ratio are drawn as droplets instead of surface.`);let h=J(`div`,``);l.append(h),s(h,`Outline`,-1,8,1,()=>e.ssm.silhouette?e.ssm.silIterations:-1,n=>{e.ssm.silhouette=n>=0,e.ssm.silIterations=Math.max(0,n),t.delete(`ssil`)},`ssi`,4,e=>e<0?`stepped`:e?`smooth ×${e}`:`raw`,`Screen-space mesh outline: stepped cells, silhouette nodes (raw), or smoothed along the outline.`),o.push(()=>{h.style.display=a.surface===3?``:`none`}),o.push(()=>{d.style.display=a.surface===0?``:`none`,p.style.display=a.filterMode===2?`none`:``,m.style.display=a.filterMode===2?``:`none`}),s(l,`Absorption`,.5,6,.1,()=>a.absorbScale,e=>{a.absorbScale=e},`ab`,2.5,e=>e.toFixed(1),`How quickly light is absorbed: higher = deeper blue.`),s(l,`Thick. blur`,0,8,.5,()=>a.thickBlurPx,e=>{a.thickBlurPx=e},`tb`,3,e=>e?`${e} px`:`off`);let g=c({pbf:`Simulation · PBF`,apic:`Simulation · APIC`,mpm:`Simulation · MLS-MPM`,grid:`Simulation · grid liquid`}[i]);if(e.apic){let t=e.apic;s(g,`Substeps`,1,4,1,()=>t.substeps,e=>{t.substeps=e},`as`,2),s(g,`Pressure`,5,60,5,()=>t.sweeps,e=>{t.sweeps=e},`ap`,20,String,`Red-black SOR sweeps per substep.`),s(g,`FLIP blend`,0,1,.05,()=>t.flip,e=>{t.flip=e},`af`,0,e=>e?e.toFixed(2):`APIC`,`0 = pure APIC (calm), 1 = FLIP (splashy, noisy).`),s(g,`Density fix`,0,1,.05,()=>t.densGain,e=>{t.densGain=e},`ad`,.2,e=>e.toFixed(2),`Pushes crowded cells apart; 0 lets the water slowly lose volume.`)}else if(e.mpm){let t=e.mpm;s(g,`Substeps`,2,10,1,()=>t.substeps,e=>{t.substeps=e},`ms`,4),s(g,`Stiffness`,1e4,2e5,1e4,()=>t.stiffness,e=>{t.stiffness=e},`mk`,5e4,e=>`${e/1e3}k`,`Stiffer = less compression, needs more substeps.`),s(g,`Viscosity`,0,60,1,()=>t.viscosity,e=>{t.viscosity=e},`mv`,30)}else if(e.grid){let t=e.grid;s(g,`Substeps`,1,4,1,()=>t.substeps,e=>{t.substeps=e},`gs`,2),s(g,`Pressure`,5,60,5,()=>t.jacobi,e=>{t.jacobi=e},`gp`,10,String,`Red-black SOR sweeps per substep.`),s(g,`Volume fix`,0,2,.1,()=>t.volGain,e=>{t.volGain=e},`gv`,1,e=>e?e.toFixed(1):`off`)}else{let t=e.sim;s(g,`Substeps`,1,4,1,()=>t.substeps,e=>{t.substeps=e},`substeps`,2),s(g,`Iterations`,1,6,1,()=>t.iterations,e=>{t.iterations=e},`iters`,2,String,`Constraint iterations per substep: more = less compression.`),s(g,`Viscosity`,0,.3,.01,()=>t.xsph,e=>{t.xsph=e},`xs`,.05,e=>e.toFixed(2),`XSPH velocity smoothing.`),s(g,`Vorticity`,0,2,.1,()=>t.vorticity,e=>{t.vorticity=e},`vc`,.4,e=>e.toFixed(1),`Puts back swirl lost to damping.`)}let _=J(`div`,`foot`),v=J(`div`,`info`,``),y=J(`button`,``,`Copy link`);y.title=`The URL holds every setting`,y.onclick=async()=>{await navigator.clipboard?.writeText(location.href),y.textContent=`Copied`,setTimeout(()=>{y.textContent=`Copy link`},1200),y.blur()};let b=J(`button`,``,`Defaults`);b.title=`Reload with default settings for this simulation`,b.onclick=()=>{location.search=i===`pbf`?``:`sim=${i}`};let x=J(`div`,`buttons`);x.append(y,b),_.append(v,x),r.append(_),o.push(()=>{v.textContent=e.info()})}let g=()=>{for(let e of o)e()};return g(),{refresh:g}}function J(e,t,n){let r=document.createElement(e);return t&&(r.className=t),n!==void 0&&(r.textContent=n),r}var Ne=.15,Y=e=>Math.abs(e)<Ne?0:(e-Math.sign(e)*Ne)/.85,Pe=class{tilt=[0,0];keys=new Set;prev=[];connected=!1;embedded=parent!==window;onConnect;constructor(){let e=this.embedded,t=new Set([`w`,`a`,`s`,`d`,`arrowup`,`arrowdown`,`arrowleft`,`arrowright`]);addEventListener(`keydown`,n=>{let r=n.key.toLowerCase();!t.has(r)||e&&r.startsWith(`arrow`)||n.target instanceof HTMLInputElement||n.target instanceof HTMLSelectElement||(this.keys.add(r),r.startsWith(`arrow`)&&n.preventDefault())}),addEventListener(`keyup`,e=>this.keys.delete(e.key.toLowerCase())),addEventListener(`blur`,()=>this.keys.clear()),addEventListener(`gamepadconnected`,()=>{this.connected=!0,this.onConnect?.(!0)}),addEventListener(`gamepaddisconnected`,()=>{this.connected=navigator.getGamepads().some(e=>e),this.onConnect?.(this.connected)})}press(e){dispatchEvent(new KeyboardEvent(`keydown`,{key:e}))}poll(e,t){let n=navigator.getGamepads?.().find(e=>e&&e.mapping===`standard`)??navigator.getGamepads?.().find(e=>e)??null,r=0,i=0,a=(...e)=>e.some(e=>this.keys.has(e));a(`arrowleft`,`a`)&&--r,a(`arrowright`,`d`)&&(r+=1),a(`arrowup`,`w`)&&(i+=1),a(`arrowdown`,`s`)&&--i;let o={tilt:this.tilt,orbit:[0,0],stir:0,stirMove:[0,0],zoom:0,connected:!!n};if(n){let e=n.axes,a=n.buttons;r+=Y(e[0]??0),i-=Y(e[1]??0);let s=Y(e[2]??0),c=Y(e[3]??0);o.stir=a[7]?.value??0,o.stir>.1?o.stirMove=[s,-c]:o.orbit=[s,c],this.embedded||(o.zoom=+!!a[13]?.pressed-!!a[12]?.pressed);let l=e=>!!a[e]?.pressed&&!this.prev[e];l(0)&&this.press(`r`),l(1)&&this.press(` `),l(2)&&this.press(`g`),l(3)&&this.press(`h`),l(4)&&!this.embedded&&t.next(-1),l(5)&&!this.embedded&&t.next(1),this.prev=a.map(e=>e.pressed)}let s=Math.hypot(r,i);s>1&&(r/=s,i/=s);let c=1-Math.exp(-e/.15);return this.tilt=[this.tilt[0]+(r-this.tilt[0])*c,this.tilt[1]+(i-this.tilt[1])*c],o.tilt=this.tilt,o}},Fe=2e3,Ie=3e3,Le=16384,Re=class{settings;n;q;log=[];intervals=[];last=0;windowStart=0;start=performance.now();refreshMs=0;bad=0;reloading=!1;stats={refreshMs:0,missed:0,median:0};constructor(e,t,n,r){this.settings=e,this.n=t,this.q=n,this.refreshMs=r;let i=sessionStorage.getItem(`pf-auto`);i&&this.log.push(...i.split(`,`)),this.log.includes(`foam off`)&&!n.has(`foam`)&&(e.foam=0),this.log.includes(`caustics off`)&&!n.has(`caus`)&&(e.caustics=0)}static async measureRefresh(e=30){let t=[];await new Promise(n=>{let r=i=>{t.push(i),t.length>e?n():requestAnimationFrame(r)};requestAnimationFrame(r)});let n=t.slice(1).map((e,n)=>e-t[n]).sort((e,t)=>e-t);return n[n.length>>1]}tick(e){if(this.reloading||document.visibilityState!==`visible`){this.last=0;return}if(this.last){let t=e-this.last;t<250&&this.intervals.push(t)}if(this.last=e,e-this.start<Ie){this.windowStart=e;return}if(e-this.windowStart<Fe)return;let t=this.intervals.sort((e,t)=>e-t);if(this.intervals=[],this.windowStart=e,t.length<20)return;let n=t.filter(e=>e>this.refreshMs*1.5).length/t.length;this.stats={refreshMs:+this.refreshMs.toFixed(2),missed:+n.toFixed(3),median:+t[t.length>>1].toFixed(2)},this.bad=n>.15?this.bad+1:0,this.bad>=2&&(this.bad=0,this.stepDown())}stepDown(){let e=this.settings,t=this.q;if(e.foam&&!t.has(`foam`))e.foam=0,this.note(`foam off`);else if(e.caustics&&!t.has(`caus`))e.caustics=0,this.note(`caustics off`);else if(this.n>Le&&!t.has(`n`)){let e=new URL(location.href);e.searchParams.set(`n`,String(Math.max(Le,this.n>>1))),this.note(`${Math.max(Le,this.n>>1)>>10}k particles`),sessionStorage.setItem(`pf-auto`,this.log.join(`,`)),this.reloading=!0,location.replace(e.toString())}}note(e){this.log.push(e),console.log(`[pf] auto quality: `+e,this.stats)}},X=new URLSearchParams(location.search),Z=(e,t)=>X.has(e)?Number(X.get(e)):t,Q=document.getElementById(`hud`),ze={1:`density grid`,2:`marching cubes`,3:`screen-space mesh`},Be=[`bilateral`,`narrow-range`,`curvature flow`];function $(e){Q.textContent=e,window.__error=e,console.error(e)}var Ve=()=>matchMedia(`(pointer: coarse)`).matches&&Math.min(screen.width,screen.height)<600;function He(e,t){let n=document.createElement(`div`);if(n.id=`poster`,n.innerHTML=`<img src="talk/hero.jpg" alt="Water simulated with 63k particles, screen-space surface"><div><p></p></div>`,n.querySelector(`p`).textContent=e,document.body.append(n),Q.textContent=``,!t)return new Promise(()=>{});let r=document.createElement(`button`);return r.textContent=t,n.querySelector(`div`).append(r),new Promise(e=>r.addEventListener(`click`,()=>{sessionStorage.setItem(`pf-live`,`1`),n.remove(),Q.textContent=`loading…`,e()}))}async function Ue(){let e=new URLSearchParams(location.search),t=parent!==window;if(!navigator.gpu)return t||He(`This browser has no WebGPU, so this is a still image. Chrome, Edge or Safari 26+ run the simulation live.`),$(`WebGPU not available in this browser.`);!t&&Ve()&&!e.has(`frames`)&&e.get(`live`)!==`1`&&!sessionStorage.getItem(`pf-live`)&&await He(`A real-time liquid simulation on your GPU: 64k particles, rendered from screen-space meshes. Heavy on a phone.`,`Run it live`);let n=await navigator.gpu.requestAdapter({powerPreference:`high-performance`});if(!n)return $(`No WebGPU adapter.`);let r=n.features.has(`timestamp-query`),i=await n.requestDevice({requiredFeatures:r?[`timestamp-query`]:[]});i.addEventListener(`uncapturederror`,e=>$(`WebGPU error: `+e.error.message)),i.lost.then(e=>$(`Device lost: `+e.message));let a=document.getElementById(`c`),o=a.getContext(`webgpu`),s=navigator.gpu.getPreferredCanvasFormat();o.configure({device:i,format:s,alphaMode:`opaque`});let c=Math.sqrt(Z(`tank`,1)),l=[2*c,1.4,+c],u=X.get(`scene`)??`dam`,[f,,p]=l,m={dam:[{o:[0,0,0],s:[.75,1.1,1]}],obstacle:[{o:[0,0,0],s:[.75,1.1,1]}],drop:[{o:[0,0,0],s:[f,.6/(f*p),p]},{o:[f/2-.3,.75,p/2-.3],s:[.6,.6,.6]}],fountain:[{o:[0,0,0],s:[f,.825/(f*p),p]}]},h=new d(i,{targetCount:Z(`n`,65536),box:l,block:[.75,1.1,1],blocks:m[u]??m.dam,substeps:Z(`substeps`,2),iterations:Z(`iters`,2),cellDiv:Z(`cd`,2)});u===`obstacle`&&(h.obstacle=[Z(`ox`,1.35),Z(`oy`,.15),p/2,Z(`or`,.24)]),u===`fountain`&&(h.pump=[f/2,p/2,Z(`pr`,.07),Z(`ps`,3.2)],h.pumpTop=.825/(f*p)),h.omega=Z(`om`,1),h.xsph=Z(`xs`,h.xsph),h.vorticity=Z(`vc`,h.vorticity);let g={mode:Z(`view`,0),filterMode:Z(`filter`,1),iterations:Z(`smooth`,2),cfIterations:Z(`cf`,40),filterRadiusRel:Z(`fr`,6),radiusRel:Z(`r`,.6),nrfThresholdRel:Z(`nt`,3),nrfClampRel:Z(`nc`,1),thickBlurPx:Z(`tb`,3),absorbScale:Z(`ab`,2.5),sprayDensity:Z(`sp`,.3),surface:Z(`surf`,3),caustics:Z(`caus`,2),foam:Z(`foam`,1)},_=new ke(i,o,s,h);_.anisoSprites=Z(`aspr`,0)>0,_.anisoScale=Z(`asps`,1),_.cfPerParticle=Z(`cfp`,0)!==0,_.cfEdge=Z(`cfe`,1),_.ssm.cellPx720=Z(`ssc`,4),_.vol.radiusRel=Z(`gr`,2.5),_.vol.iso=Z(`gi`,.5),_.vol.writeParams(),_.ssm.silhouette=Z(`ssil`,1)!==0&&Z(`ssi`,4)>=0,_.ssm.silIterations=Math.max(0,Z(`ssi`,4));let v;window.__sim=h;let y;new URLSearchParams(location.search).get(`sim`)===`apic`&&(y=new ie(i,h,Z(`ac`,2),Z(`aw`,1.8)),y.substeps=Z(`as`,2),y.sweeps=Z(`ap`,20),y.flip=Z(`af`,0),y.densGain=Z(`ad`,.2));let b;new URLSearchParams(location.search).get(`sim`)===`mpm`&&(b=new te(i,h,Z(`mc`,2)),b.substeps=Z(`ms`,4),b.stiffness=Z(`mk`,5e4),b.viscosity=Z(`mv`,30),b.gamma=Z(`mg`,4),b.volMin=Z(`mr`,.5),b.wall=Z(`mw`,.5)),new URLSearchParams(location.search).get(`sim`)===`grid`&&(_.vol.external=!0,v=new S(i,l,[.75,1.1,1],_.vol,Z(`gw`,1.8)),v.substeps=Z(`gs`,2),v.jacobi=Z(`gp`,10),v.volGain=Z(`gv`,1),v.redist=Z(`gd`,2),(g.surface<1||g.surface>2)&&(g.surface=2),g.sprayDensity=0);let x=[1,.45,.5],C={yaw:Z(`yaw`,.55),pitch:Z(`pitch`,.42),dist:Z(`dist`,3.1),fovy:45*Math.PI/180,cx:Z(`cx`,0)},w=()=>{let e=Math.cos(C.pitch),t=W(x,G([Math.cos(C.yaw),0,-Math.sin(C.yaw)],-C.cx)),n=W(t,G([e*Math.sin(C.yaw),Math.sin(C.pitch),e*Math.cos(C.yaw)],C.dist)),r=De(n,t),i=_.width/_.height,a=Ee(C.fovy,i,.05,50);return{...r,eye:n,look:t,proj:a,focal:[a[0],a[5]],dist:C.dist}},T={stir:!1,orbit:!1,x:0,y:0,world:[0,0,0],prevWorld:null,vel:[0,0,0]};a.addEventListener(`contextmenu`,e=>e.preventDefault()),a.addEventListener(`pointerdown`,e=>{a.setPointerCapture(e.pointerId),e.button===2||e.shiftKey?(T.stir=!0,T.prevWorld=null):T.orbit=!0,T.x=e.clientX,T.y=e.clientY}),a.addEventListener(`pointerup`,()=>{T.stir=T.orbit=!1,T.vel=[0,0,0]}),a.addEventListener(`pointermove`,e=>{T.orbit&&(C.yaw-=(e.clientX-T.x)*.006,C.pitch=Math.min(1.45,Math.max(.02,C.pitch+(e.clientY-T.y)*.006))),T.x=e.clientX,T.y=e.clientY}),a.addEventListener(`wheel`,e=>{(parent===window||e.ctrlKey||e.metaKey)&&(C.dist=Math.min(10,Math.max(1,C.dist*Math.exp(e.deltaY*.001))),e.preventDefault())},{passive:!1});let ee=e=>{let t=a.getBoundingClientRect(),n=(T.x-t.left)/t.width*2-1,r=1-(T.y-t.top)/t.height*2,i=W(W(G(e.x,n/e.focal[0]),G(e.y,r/e.focal[1])),G(e.z,-1)),o=K(we(e.look,e.eye),e.z)/K(i,e.z);return W(e.eye,G(i,o))},E=new Pe,D={on:!1,p:[0,0,0]},O=[`dam`,`obstacle`,`drop`,`fountain`],ne=e=>{let t=new URL(location.href),n=Math.max(0,O.indexOf(t.searchParams.get(`scene`)??`dam`));t.searchParams.set(`scene`,O[(n+e+O.length)%O.length]),location.href=t.toString()},re=(e,t)=>{let n=E.poll(t,{next:ne});C.yaw-=n.orbit[0]*t*2,C.pitch=Math.min(1.45,Math.max(.02,C.pitch+n.orbit[1]*t*1.5)),C.dist=Math.min(10,Math.max(1,C.dist*Math.exp(n.zoom*t*1.2)));let r=[Math.cos(C.yaw),0,-Math.sin(C.yaw)],i=[-Math.sin(C.yaw),0,-Math.cos(C.yaw)],a=W(G(r,n.tilt[0]),G(i,n.tilt[1])),o=Math.hypot(a[0],a[2]),s=.5*Math.min(1,o),c=o>1e-4?G(a,1/o):[0,0,0];if(h.gravity=[9.81*Math.sin(s)*c[0],-9.81*Math.cos(s),9.81*Math.sin(s)*c[2]],n.stir>.1){D.on||(D.on=!0,D.p=[...x]);let r=W(G(e.x,n.stirMove[0]*1.6),G(e.y,n.stirMove[1]*1.6)),i=h.box;return D.p=W(D.p,G(r,t)).map((e,t)=>Math.min(i[t],Math.max(0,e))),T.world=D.p,T.vel=r,.5*n.stir}return D.on&&(D.on=!1,T.vel=[0,0,0]),0},k=!1;addEventListener(`keydown`,e=>{e.key>=`0`&&e.key<=`6`?g.mode=Number(e.key):e.key===` `?k=!k:e.key===`r`?(h.reset(),v?.reset(),b?.reset(),y?.reset()):e.key===`f`?g.filterMode=(g.filterMode+1)%3:e.key===`g`?g.surface=v?3-g.surface:(g.surface+1)%4:e.key===`]`?g.filterMode===2?g.cfIterations=Math.min(200,g.cfIterations+10):g.iterations=Math.min(6,g.iterations+1):e.key===`[`&&(g.filterMode===2?g.cfIterations=Math.max(0,g.cfIterations-10):g.iterations=Math.max(0,g.iterations-1))}),addEventListener(`message`,e=>{let t=e.data?.pf;t&&e.source===parent&&(t.settings&&Object.assign(g,t.settings),t.camera&&Object.assign(C,t.camera),t.reset&&(h.reset(),v?.reset(),b?.reset(),y?.reset()),typeof t.paused==`boolean`&&(k=t.paused),typeof t.key==`string`&&dispatchEvent(new KeyboardEvent(t.up?`keyup`:`keydown`,{key:t.key})))});let A=parent!==window;A&&addEventListener(`keydown`,e=>{e.isTrusted&&/^(Arrow(Up|Down|Left|Right)|Page(Up|Down))$/.test(e.key)&&(e.preventDefault(),parent.postMessage({pfKey:e.key},`*`))});let j=r?new Ge(i):null,M=X.get(`res`)?.match(/^(\d+)x(\d+)$/),N=Z(`px`,2.1)*1e6,ae=()=>{let e=Math.max(1,a.clientWidth*a.clientHeight),t=Math.min(devicePixelRatio,2,Math.sqrt(N/e)),n=M?+M[1]:Math.max(1,Math.floor(a.clientWidth*t)),r=M?+M[2]:Math.max(1,Math.floor(a.clientHeight*t));(a.width!==n||a.height!==r)&&(a.width=n,a.height=r),_.resize(n,r)},P=1/60,F=(e,t)=>{ae();let n=w();if(T.stir){let e=ee(n);T.prevWorld&&(T.vel=G(we(e,T.prevWorld),1/P)),T.prevWorld=e,T.world=e}let r=re(n,P),a=T.stir?.5:r;h.writeParams(T.world,T.vel,a,P),v?.writeParams(P,h.gravity[1]),b?.writeParams(T.world,T.vel,a,P),y?.writeParams(T.world,T.vel,a,P),_.updateCamera(n,g);let o=i.createCommandEncoder();if(t)t.beginFrame(),e&&(v??b??y??h).encodeProfiled(o,t),_.encode(o,g,void 0,t),t.resolve(o),i.queue.submit([o.finish()]);else{if(e){let e=o.beginComputePass({timestampWrites:j?{querySet:j.qs,beginningOfPassWriteIndex:0,endOfPassWriteIndex:1}:void 0});(v??b??y??h).encode(e),e.end()}_.encode(o,g,j?{querySet:j.qs,begin:2,end:3}:void 0),j?.resolve(o),i.queue.submit([o.finish()]),j?.read(e)}},I=y?`${h.n.toLocaleString()} particles · ${y.flip>0?`FLIP ${y.flip}`:`APIC`} grid ${y.dims.join(`×`)} · ${y.substeps} substeps × ${y.sweeps} SOR sweeps`:b?`${h.n.toLocaleString()} particles · MLS-MPM grid ${b.dims.join(`×`)} · ${b.substeps} substeps`:v?`grid liquid ${v.dims.join(`×`)} (level set, MAC) · ${v.substeps} substeps × ${v.jacobi} SOR sweeps`:`${h.n.toLocaleString()} particles · d=${h.d.toFixed(4)} h=${h.h.toFixed(4)} · grid ${h.gridDim.join(`×`)} · ${h.substeps}×${h.iterations} PBF`;if(console.log(`[pf] `+I+` · rho0=${h.rho0.toFixed(1)} · adapter ${n.info?.vendor}/${n.info?.architecture} · timestamps ${r}`),X.has(`frames`)){let e=Z(`frames`,240),t=Z(`warm`,60),a=X.get(`profile`)===`1`&&r?new Ae(i):void 0,o=[],s=[],c=[],u={},d=X.get(`sync`)===`1`,f=[],p=performance.now();for(let n=0;n<t+e;n++){let e=performance.now();F(!0,a),d?await i.queue.onSubmittedWorkDone():(f.push(i.queue.onSubmittedWorkDone()),f.length>2&&await f.shift());let r=performance.now(),l=d?r-e:r-p;p=r;let m=n>=t;if(a){let e=a.read().then(e=>{if(e&&m)for(let[e,t]of Object.entries(a.last))(u[e]??=[]).push(t)});d&&await e}else j&&d&&await j.settled();m&&(o.push(l),!a&&j&&j.simMs>0&&(s.push(j.simMs),c.push(j.renderMs)))}await Promise.all(f),await new Promise(e=>setTimeout(e,100));let m=e=>[...e].sort((e,t)=>e-t),x=e=>{if(!e.length)return null;let t=m(e),n=e=>+e.toFixed(3);return{med:n(t[t.length>>1]),p90:n(t[Math.floor(t.length*.9)]),mean:n(e.reduce((e,t)=>e+t,0)/e.length)}},S=Object.fromEntries(Object.entries(u).map(([e,t])=>[e,x(t)])),C=e=>{let t=Object.keys(u).filter(t=>t.startsWith(e));return t.length?x(u[t[0]].map((e,n)=>t.reduce((e,t)=>e+u[t][n],0))):null};window.__stats={n:h.n,frames:e,warm:t,profile:!!a,sync:d,res:[_.width,_.height],box:l,volDims:_.vol.dims,gridDims:v?.dims,apicDims:y?.dims,mpmDims:b?.dims,substeps:h.substeps,iterations:h.iterations,filter:ze[g.surface]??Be[g.filterMode],smooth:g.filterMode===2?_.cfRun:g.iterations,adapter:`${n.info?.vendor}/${n.info?.architecture}`,ua:navigator.userAgent,wall:x(o),sim:a?C(`sim.`):x(s),render:a?C(`r.`):x(c),passes:a?S:void 0,probe:await We(i,h)},console.log(`[pf] stats `+JSON.stringify(window.__stats)),window.__render=async(e,t)=>{g.mode=e,t!==void 0&&(g.surface=t),F(!1),await i.queue.onSubmittedWorkDone()},window.__depth=async()=>{let e=_.finalDepth,t=e.width,n=e.height,r=Math.ceil(t*4/256)*256,a=i.createBuffer({size:r*n,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ}),o=i.createCommandEncoder();o.copyTextureToBuffer({texture:e},{buffer:a,bytesPerRow:r},[t,n]),i.queue.submit([o.finish()]),await a.mapAsync(GPUMapMode.READ);let s=new Float32Array(a.getMappedRange()),c=new Float32Array(t*n);for(let e=0;e<n;e++)c.set(s.subarray(e*r/4,e*r/4+t),e*t);return a.destroy(),{w:t,h:n,focal:_.focal,invView:Array.from(_.invView),box:Array.from(h.box),d:h.d,data:c}},window.__voxel=(e,t=!1)=>_.rebuildVolume(e,t),window.__settings=g,window.__renderer=_,window.__step=async e=>{for(let t=0;t<e;t++)F(!0);await i.queue.onSubmittedWorkDone()},window.__done=!0,Q.textContent=I;return}let oe=performance.now(),L=0,R=0,z=0,se=0;window.__pf={sim:h,settings:g,renderer:_,grid:v,mpm:b,apic:y,probe:()=>We(i,h),stats:()=>({fps:z,simMs:j?.simMs,renderMs:j?.renderMs,simFrames:se,simTime:se*P,vis:document.visibilityState}),pause:e=>{k=e}};let ce=Me({settings:g,sim:h,ssm:_.ssm,apic:y,mpm:b,grid:v,paused:()=>k,setPaused:e=>{k=e},reset:()=>{h.reset(),v?.reset(),b?.reset(),y?.reset()},info:()=>`${I} · ${_.width}×${_.height}`+(g.surface===3?` · mesh ${_.ssm.gw}×${_.ssm.gh}`:g.surface>=1?` · density grid ${_.vol.dims.join(`×`)}`:g.filterMode===2?` · curvature flow ${_.cfRun} at ½ res`:``)});addEventListener(`keydown`,()=>ce.refresh());let B=document.querySelector(`.hint`),le=B?.textContent??``,V=e=>{B&&(B.textContent=e?`L-stick: tilt · R-stick: orbit · R2 + R-stick: stir · A reset · B pause · X surface · Y panel · L1/R1 scene`:le)};E.onConnect=V,V(navigator.getGamepads?.().some(e=>e)??!1);let H=X.get(`auto`)!==`0`&&!A?new Re(g,h.n,X,await Re.measureRefresh()):null;window.__pf.auto=H;let U=()=>{H?.tick(performance.now()),F(!k),k||se++;let e=performance.now();L+=e-oe,oe=e,R++,L>500&&(z=R*1e3/L,L=0,R=0,Q.textContent=`${z.toFixed(0)} fps`+(j?` · sim ${j.simMs.toFixed(1)} ms · render ${j.renderMs.toFixed(1)} ms`:``)+(H?.log.length?` · auto: ${H.log.join(`, `)}`:``),ce.refresh(),A&&parent.postMessage({pfStats:{n:h.n,fps:z,simMs:j?.simMs,renderMs:j?.renderMs,w:_.width,h:_.height,cfRun:_.cfRun}},`*`)),requestAnimationFrame(U)};requestAnimationFrame(U)}async function We(e,t){let n=t.n*16,r=t.numCells*4,i=e.createBuffer({size:n*2+r,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ}),a=e.createCommandEncoder();a.copyBufferToBuffer(t.buffers.pos,0,i,0,n),a.copyBufferToBuffer(t.buffers.vel,0,i,n,n),a.copyBufferToBuffer(t.buffers.cellCount,0,i,n*2,r),e.queue.submit([a.finish()]),await i.mapAsync(GPUMapMode.READ);let o=i.getMappedRange().slice(0),s=new Float32Array(o,0,t.n*8),c=new Uint32Array(o,n*2,t.numCells);i.unmap(),i.destroy();let l=0,u=0,d=0;for(let e of c)l=Math.max(l,e),u+=e*e,e&&d++;let f={max:l,meanOccupied:+(t.n/d).toFixed(2),work:+(u/t.n).toFixed(2)},p=[],m=0,h=0,g=0,_=0;for(let e=0;e<t.n;e++){let n=s[e*4+1],r=t.n*4+e*4,i=Math.hypot(s[r],s[r+1],s[r+2]);!Number.isFinite(i)||!Number.isFinite(n)?g++:(p.push(i),_+=n,h=Math.max(h,n),n>.5&&m++)}p.sort((e,t)=>e-t);let v=e=>+p[Math.min(p.length-1,Math.floor(e*p.length))].toFixed(3),y=t.n*t.d**3/(t.box[0]*t.box[2]),b=+(1-2*(_/p.length)/y).toFixed(3);return{cells:f,nan:g,compression:b,meanY:+(_/p.length).toFixed(3),maxY:+h.toFixed(3),fracAbove05:+(m/t.n).toFixed(4),v50:v(.5),v99:v(.99),vmax:v(1)}}var Ge=class{qs;resolveBuf;readBuf;pending=null;copied=!1;simMs=0;renderMs=0;constructor(e){this.qs=e.createQuerySet({type:`timestamp`,count:4}),this.resolveBuf=e.createBuffer({size:32,usage:GPUBufferUsage.QUERY_RESOLVE|GPUBufferUsage.COPY_SRC}),this.readBuf=e.createBuffer({size:32,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ})}resolve(e){e.resolveQuerySet(this.qs,0,4,this.resolveBuf,0),this.copied=!this.pending,this.copied&&e.copyBufferToBuffer(this.resolveBuf,0,this.readBuf,0,32)}read(e){this.copied&&(this.pending=this.readBuf.mapAsync(GPUMapMode.READ).then(()=>{let t=new BigUint64Array(this.readBuf.getMappedRange()),n=(e,t)=>t>e?Number(t-e)/1e6:0;this.simMs=e?n(t[0],t[1]):0,this.renderMs=n(t[2],t[3]),this.readBuf.unmap(),this.pending=null}))}settled(){return this.pending??Promise.resolve()}};Ue().catch(e=>$(String(e?.stack??e)));