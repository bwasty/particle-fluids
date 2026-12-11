import type { Sim } from './sim';
import { RenderTarget, StorageBufferAttribute } from 'three/webgpu';
import { CausticScenes } from './tslRaster';
import type { WebGPURenderer } from 'three/webgpu';
import { TslCaustics } from './tslCaustics';
type V3 = [number, number, number];
/**
 * Caustics on the tank floor (see shaders/caustics.ts): light-view depth map of the particles,
 * a smoothed node grid on it, refraction to the floor, and a floor-space caustic map drawn either
 * as a caustic mesh (mode 1) or as photon splats (mode 2). The scene pass multiplies the floor by it.
 */
export declare class Caustics {
    private device;
    private sim;
    private renderer?;
    /** light-map width in texels (height follows the aspect of the tank's light-space footprint) */
    lightWidth: number;
    /** node spacing in light-map texels */
    cellPx: number;
    /** binomial smoothing passes (X + Y each) */
    iterations: number;
    /** floor map texels per metre */
    floorRes: number;
    /** splat σ in node spacings on the floor (mode 2) */
    splatRel: number;
    readonly map: GPUTexture;
    /** the caustic map as a three.js render target (when built with a renderer); both paths draw into it */
    mapRT?: RenderTarget;
    /** TSL raster passes (light depth, splats, caustic mesh) as three.js scenes */
    scenes?: CausticScenes;
    /** draw the light depth and the map with the three.js scenes (else the WGSL pipelines) */
    tslRaster: boolean;
    private clearTmp;
    readonly fsize: [number, number];
    private lsize;
    private nodes;
    private depth;
    private uX;
    private uY;
    private zA;
    private zB;
    private hits;
    private pDepth;
    private pMesh;
    private pSplat;
    private pInit;
    private pSmooth;
    private pRefract;
    private bg;
    /** TSL node passes (tslCaustics.ts), when built with a renderer */
    tsl?: TslCaustics;
    /** run the node passes in TSL (default when available); false: the WGSL reference */
    tslPasses: boolean;
    private depthRT?;
    private L;
    private u;
    private v;
    private o;
    private ext;
    private sMax;
    private sRange;
    /**
     * device: the WGSL passes (omit for TSL only, then renderer and posAttr are required and nothing
     * uses three.js internals); renderer + posAttr: the TSL passes and three.js scenes.
     */
    constructor(device: GPUDevice | undefined, sim: Sim, lightDir: V3, renderer?: WebGPURenderer | undefined, posAttr?: StorageBufferAttribute);
    private box;
    /** mirroring in x / z (1 = mirrored): the passes always see the light from +x, +z */
    flip: [number, number];
    /** the light frame (L, u, v) and the tank's light-space bounds; the light comes from +x, +z after mirroring */
    private frame;
    /**
     * Points the light (direction towards the light, tank space). Any direction with y > 0 works;
     * returns false (and changes nothing) when it can't be used: light from below, or a mirrored
     * light on the WGSL reference passes.
     */
    setLight(dir: V3): boolean;
    writeParams(radius: number, spray: number): void;
    /**
     * mode 1: caustic mesh, 2: photon splats; the map then holds the relative irradiance on the floor
     * (1 = unchanged). WGSL passes go into `enc` (created when needed); three.js passes submit
     * themselves, after flushing it. Returns the encoder still to submit, if any.
     */
    encode(enc: GPUCommandEncoder | undefined, mode: number, timestampWrites?: GPUComputePassTimestampWrites, first?: GPURenderPassTimestampWrites): GPUCommandEncoder | undefined;
    /** the WGSL node passes (init, smoothing, refraction) */
    encodeNodes(enc: GPUCommandEncoder, timestampWrites?: GPUComputePassTimestampWrites): void;
}
export {};
