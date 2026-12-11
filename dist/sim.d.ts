import type { Profiler } from './profiler';
export type Vec3 = [number, number, number];
export interface SimOptions {
    targetCount: number;
    box: Vec3;
    block: Vec3;
    /** initial water as several boxes (origin, size); replaces `block` when given (scenes) */
    blocks?: {
        o: Vec3;
        s: Vec3;
    }[];
    /** keep only lattice points where this is true (tank space); the spacing is refitted to the count */
    fillMask?: (x: number, y: number, z: number) => boolean;
    substeps: number;
    iterations: number;
    /** grid cells per kernel radius h (1 or 2); 2 = cells of h/2, searched 5×5×5: fewer candidates */
    cellDiv?: number;
    /** three.js library: allocate a storage buffer (so TSL kernels can share it); default: device.createBuffer */
    alloc?: (name: string, size: number, init?: Float32Array) => GPUBuffer;
    /** false: no WGSL pipelines and no uniform buffer (the TSL solver runs every kernel) */
    wgsl?: boolean;
    /** with wgsl: false, how reset() uploads initial data (three.js attribute upload) */
    upload?: (name: string, data: Float32Array) => void;
}
/**
 * Position-based fluids on the GPU. Particle spacing d is derived from the target count and the
 * block volume, with h = 2d. Mass is 1, and rho0 is measured on the initial lattice, so the fluid
 * starts at rest density.
 */
export declare class Sim {
    private device;
    readonly n: number;
    readonly d: number;
    readonly h: number;
    readonly rho0: number;
    readonly gridDim: Vec3;
    readonly numCells: number;
    readonly cell: number;
    readonly box: Vec3;
    readonly buffers: Record<string, GPUBuffer>;
    substeps: number;
    iterations: number;
    epsRel: number;
    scorrRel: number;
    xsph: number;
    /** over-relaxation of the position correction */
    omega: number;
    /** vorticity confinement strength ε (m/s): keeps swirls alive */
    vorticity: number;
    gravity: Vec3;
    /** static sphere obstacle: centre and radius (radius 0 = none) */
    obstacle: [number, number, number, number];
    /** fountain pump: particles in the cylinder (x, z, radius) below pumpTop are driven upwards at speed */
    pump: [number, number, number, number];
    pumpTop: number;
    /** three.js library: colliders in tank space, 12 floats each (see PARAMS_WGSL); at most MAX_COLLIDERS */
    colliders: Float32Array[];
    private params?;
    readonly hasWgsl: boolean;
    private upload?;
    readonly paramData: ArrayBuffer;
    private f32;
    private u32;
    private passes;
    private initial;
    private denom;
    constructor(device: GPUDevice, opts: SimOptions);
    private makePass;
    reset(): void;
    /** Called once per frame (substep dt = frameDt / substeps). */
    writeParams(mouse: Vec3, mouseVel: Vec3, mouseStrength: number, frameDt: number): void;
    /** kernel names in dispatch order for one frame */
    schedule(): string[];
    dispatch(pass: GPUComputePassEncoder, name: string): void;
    /** anisotropic kernels into buffers.aniso (on demand, after a frame; see KERNELS.aniso) */
    encodeAniso(pass: GPUComputePassEncoder): void;
    /** false while APIC or MLS-MPM moves the particles: pos is then not in cell order */
    posSorted: boolean;
    /** the whole frame in one compute pass (normal operation) */
    encode(pass: GPUComputePassEncoder): void;
    /** one compute pass per kernel dispatch, each timed as 'sim.<kernel>' (profiling; adds pass overhead) */
    encodeProfiled(enc: GPUCommandEncoder, prof: Profiler): void;
}
