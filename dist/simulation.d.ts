import { Group, StorageInstancedBufferAttribute, Vector3 } from 'three/webgpu';
import type { Object3D } from 'three/webgpu';
import type { WebGPURenderer } from 'three/webgpu';
import { Sim, type Vec3 } from './sim';
import type { Profiler } from './profiler';
import { TslSolver, type FluidForce, type FluidSdf } from './tslSolver';
export type { FluidForce, FluidSdf };
type U<T> = {
    value: T;
};
/** a pump from FluidSimulation.addJet; the fields are TSL uniforms (set .value any frame) */
export interface FluidJet {
    position: U<Vector3>;
    direction: U<Vector3>;
    radius: U<number>;
    length: U<number>;
    speed: U<number>;
    gain: U<number>;
    remove(): void;
}
/** A scene object that pushes the water (tank space is derived from `FluidSimulation.frame`). */
export interface Collider {
    object: Object3D;
    kind: 'sphere' | 'box';
    size: Vector3;
}
export type { Vec3 };
/** Thrown by `FluidSimulation.create` when the renderer cannot run the solver. */
export declare class FluidUnsupportedError extends Error {
    readonly name = "FluidUnsupportedError";
}
export interface FluidSimulationOptions {
    /** target particle count; the actual one (FluidSimulation.count) is the nearest lattice's */
    count?: number;
    /** tank size in metres; the tank spans [0, box] in the fluid's local space */
    box?: Vec3;
    /** initial water as boxes (origin, size), in tank space */
    blocks?: {
        o: Vec3;
        s: Vec3;
    }[];
    /**
     * The container: 'box' (default) the tank's walls; 'cylinder' a vertical round tank of radius
     * min(box.x, box.z) / 2 centred in the box. It adds the matching SDF collider (TSL solver) and
     * trims the initial water to the circle. `{ cylinder: { radius, height, depth } }` derives the box
     * (2·radius + 2 cm wide, `height` tall, default 2·radius) and, without `blocks`, fills it `depth`
     * metres deep (default 0.3 × height).
     */
    shape?: 'box' | 'cylinder' | {
        cylinder: {
            radius: number;
            height?: number;
            depth?: number;
        };
    };
    /**
     * Keep only initial particles where fillMask(x, y, z) is true (tank space), e.g. inside your own
     * SDF domain. The spacing is refitted so the count stays near `count`.
     */
    fillMask?: (x: number, y: number, z: number) => boolean;
    substeps?: number;
    iterations?: number;
    /**
     * 'tsl' (default): the solver as TSL compute nodes, run with renderer.compute(). 'wgsl': the
     * original WGSL kernels (the reference).
     */
    solver?: 'wgsl' | 'tsl';
    /** TSL mode only: also build the WGSL kernels on the same buffers (the exactness checks) */
    withReference?: boolean;
    /**
     * TSL mode: let the rendering classes build their WGSL reference passes too (FluidSurface
     * `passes: 'wgsl' | 'both'`, FluidCaustics). Off by default: then nothing uses three.js internals.
     */
    wgslPasses?: boolean;
}
/**
 * Position-based fluids (Macklin & Müller 2013) on the renderer's own GPUDevice.
 * The solver is the WGSL of the research app (`web/src/sim.ts`), unchanged. After each step the
 * particle positions are copied into `positions`, a three.js storage attribute that TSL
 * materials can read.
 */
export declare class FluidSimulation {
    private renderer3;
    readonly sim: Sim;
    /**
     * The actual particle count: the initial lattice nearest to the requested `count` (rounded to
     * whole layers per block, and trimmed by shape / fillMask), so usually a little off.
     */
    readonly count: number;
    /** particle spacing d in metres (lattice step of the initial water; kernel radius h = 2d) */
    readonly spacing: number;
    /** xyz = position in tank space, w = density ratio (spray < 1) */
    readonly positions: StorageInstancedBufferAttribute;
    /** per-particle foam amount (0..1+), from the PBF `final` kernel */
    readonly foam: StorageInstancedBufferAttribute;
    private foamTarget;
    /** the renderer's GPUDevice (three.js internals: only the WGSL paths use it) */
    get device(): GPUDevice;
    /**
     * Whether WGSL objects exist next to the TSL ones (solver: 'wgsl', withReference, or wgslPasses):
     * only then do the solver's buffers have GPUBuffers and the rendering passes build WGSL.
     */
    readonly wgsl: boolean;
    private target;
    paused: boolean;
    /** optional GPU timing (benchmarks): one 'sim' slot per step */
    profiler?: Profiler;
    /** the TSL kernels, when created with solver: 'tsl' */
    tsl?: TslSolver;
    /** in TSL mode, the kernel names that run in TSL (default: all ported ones) */
    tslKernels: Set<string>;
    private renderer?;
    private constructor();
    /**
     * Whether the water can run on this renderer: true only on the WebGPU backend. On three.js's
     * WebGL2 fallback the library shows no water (no CPU or wave stand-in); the app decides what to show.
     */
    static isSupported(renderer: WebGPURenderer): Promise<boolean>;
    /** `renderer` must be a WebGPURenderer on the WebGPU backend; otherwise throws FluidUnsupportedError. */
    static create(renderer: WebGPURenderer, o?: FluidSimulationOptions): Promise<FluidSimulation>;
    /**
     * The object whose local space is the tank (spans [0, box]); usually the parent of the surface.
     * Colliders and gravity are converted into it every step. Without it, the tank is at the origin.
     */
    frame: Object3D | null;
    /** the floor centre in tank space, (box.x / 2, 0, box.z / 2): the axis of a cylinder tank */
    get center(): Vec3;
    /**
     * A frame whose origin is the tank's floor centre: returns an outer group to place in your scene
     * (put it where the middle of the tank floor should be) and makes its inner child `fluid.frame`.
     * Add the surface and foam to `fluid.frame`. Forces, SDFs and jets still take tank space (corner
     * at 0; `fluid.center` is the middle).
     */
    centeredFrame(): Group;
    /** gravity in world space (m/s²); rotated into the tank frame, so a tilted tank sloshes */
    gravity: Vector3;
    private colliders;
    /** Make `object` push the water as a sphere of `radius` (world units) around its origin. */
    addSphereCollider(object: Object3D, radius: number): Collider;
    /** Make `object` push the water as a box of `size` (its local units, so its scale applies). */
    addBoxCollider(object: Object3D, size: Vector3 | Vec3): Collider;
    /** simulated time in seconds (the `time` passed to user forces and SDF colliders) */
    time: number;
    /**
     * Adds a force written in TSL: fn(position, velocity, time) returns an acceleration in m/s²
     * (vec3, tank space). Example: a vortex, `(p) => vec3(p.z.sub(0.5).negate(), 0, p.x.sub(1)).mul(4)`.
     * Needs the TSL solver. Recompiles the solver kernels; returns fn, for removeForce.
     */
    addForce(fn: FluidForce): FluidForce;
    /**
     * A pump: water inside a cylinder (from `position` along `direction`, `radius` wide, `length`
     * long; tank space) is driven towards `speed` m/s along `direction`. `gain` (1/s, default 30)
     * sets how fast it gets there. Change jet.speed.value / jet.position.value per frame; jet.remove()
     * takes it out. Needs the TSL solver.
     */
    addJet(o: {
        position: Vec3;
        direction?: Vec3;
        radius?: number;
        length?: number;
        speed?: number;
        gain?: number;
    }): FluidJet;
    removeForce(fn: FluidForce): void;
    /**
     * Adds a collider given as a signed distance function in TSL: fn(position, time) returns the
     * distance in metres (tank space, negative inside). Particles are pushed out along its gradient.
     * Needs the TSL solver. Recompiles the solver kernels; returns fn, for removeSdfCollider.
     */
    addSdfCollider(fn: FluidSdf): FluidSdf;
    removeSdfCollider(fn: FluidSdf): void;
    private needTsl;
    removeCollider(c: Collider): void;
    private add;
    private syncColliders;
    reset(): void;
    /** Advance by dt seconds (one frame; split into `substeps`). Call before renderer.render(). */
    step(dt?: number): void;
    /**
     * TSL mode: each run of WGSL kernels is one compute pass and submission, each run of TSL kernels
     * one renderer.compute([...]) call (one pass, its own submission). Queue order keeps them in
     * sequence; with every kernel in TSL a frame is a single renderer.compute() call.
     */
    private stepMixed;
    private copyOut;
}
