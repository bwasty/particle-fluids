import { StorageBufferAttribute, StorageInstancedBufferAttribute } from 'three/webgpu';
import type { ComputeNode, WebGPURenderer } from 'three/webgpu';
import type { Sim } from './sim';
/**
 * Allocates the solver's buffers as three.js storage attributes. Pass `alloc` to the Sim; the
 * attributes stay in `attrs` for the TSL kernels.
 */
export declare class TslBuffers {
    private renderer;
    readonly shared: boolean;
    readonly attrs: Record<string, StorageBufferAttribute | StorageInstancedBufferAttribute>;
    /**
     * shared: also hand the GPUBuffers to WGSL (the reference solver or WGSL rendering passes read
     * them); this needs three.js's backend. Without it the attributes are plain three.js objects,
     * created on the GPU by three.js on first use (filled with their array: the initial state).
     */
    constructor(renderer: WebGPURenderer, shared?: boolean);
    alloc: (name: string, size: number, init?: Float32Array) => GPUBuffer;
    /** reset upload through three.js: the attribute's array, re-sent on its next use */
    /** set once three.js has used the attributes (after the first renderer.compute) */
    live: boolean;
    upload: (name: string, data: Float32Array) => void;
    node(name: string): any;
}
/** A user force: acceleration (m/s², tank space) from particle position, velocity and time (s). */
export type FluidForce = (position: any, velocity: any, time: any) => any;
/** A user collider: signed distance (m, tank space; < 0 inside) at a point. */
export type FluidSdf = (position: any, time: any) => any;
/** The solver kernels in TSL. `kernels[name]` is the compute node that replaces WGSL kernel `name`. */
export declare class TslSolver {
    private sim;
    private bufs;
    readonly kernels: Record<string, ComputeNode>;
    readonly buffers: TslBuffers;
    /** user forces and SDF colliders, compiled into predict and delta (see rebuild) */
    readonly forces: FluidForce[];
    readonly sdfs: FluidSdf[];
    readonly time: any;
    private dt;
    private n;
    private numCells;
    private cell;
    private gx;
    private gy;
    private gz;
    private numColliders;
    private pv;
    private pa;
    constructor(sim: Sim, bufs: TslBuffers);
    private helpers;
    /** neighbour loop of shaders/sim.ts ("Strips"): body(j) for every particle in the 3 x-cells rows */
    private neighbors;
    private buildSolver;
    /** rebuild the kernels after forces or SDF colliders change (recompiles the pipelines) */
    rebuild(): void;
    /** copy the parameters the TSL kernels use from the Sim's uniform block (call after writeParams) */
    syncParams(): void;
}
