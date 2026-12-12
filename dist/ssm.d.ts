import { StorageBufferAttribute } from 'three/webgpu';
import type { Texture, WebGPURenderer } from 'three/webgpu';
import { TslSsm } from './tslSsm';
/** Screen-space meshes (see shaders/ssm.ts): node grid over the sphere depth, smoothed, meshed. */
export declare class ScreenSpaceMesh {
    private device?;
    private camBuf?;
    private renderer?;
    /** grid spacing in pixels at 720p (scaled with the height) */
    cellPx720: number;
    /** binomial smoothing iterations (X + Y each) */
    iterations: number;
    /** depth jump that separates surfaces, in render radii */
    jumpRel: number;
    /** silhouette nodes on the outer outline (false: cells with empty corners are skipped) */
    silhouette: boolean;
    /** outline smoothing iterations (rounded up to even) and the weight of each */
    silIterations: number;
    silWeight: number;
    /** TSL path: split cells at depth jumps (waterlines, overlapping water) at exact crossings */
    innerSilhouettes: boolean;
    gw: number;
    gh: number;
    private uX;
    private uY;
    private pInit;
    private pSmooth;
    private pNormals;
    private pSilInit;
    private pSilSmooth;
    private silA?;
    private silB?;
    private zA?;
    private zB?;
    private n?;
    private bg?;
    private cell;
    /** TSL mode: node buffers are three.js attributes and the node passes are TSL compute (tslSsm.ts) */
    tsl?: TslSsm;
    attrs: Record<string, StorageBufferAttribute>;
    /** device and camBuf: the WGSL reference passes (omit for TSL only: no three.js internals) */
    constructor(device?: GPUDevice | undefined, camBuf?: GPUBuffer | undefined, renderer?: WebGPURenderer | undefined);
    /** (re)allocate the node grid for a w×h target reading the sphere depth `raw` */
    resize(w: number, h: number, raw?: GPUTexture, rawTex?: Texture): void;
    writeParams(radius: number, size?: [number, number], focal?: [number, number]): void;
    encodeNodes(enc: GPUCommandEncoder, timestampWrites?: GPUComputePassTimestampWrites): void;
    /** the TSL node passes in WGSL order (renderer.compute(...) them) */
    tslNodes(): import("three/webgpu").ComputeNode[];
}
