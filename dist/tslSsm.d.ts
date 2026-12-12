import type { ComputeNode, StorageBufferAttribute, Texture } from 'three/webgpu';
export declare class TslSsm {
    readonly kernels: Record<string, ComputeNode>;
    readonly gw: any;
    readonly gh: any;
    readonly cell: any;
    readonly jump: any;
    readonly silW: any;
    /** 1: split cells with a depth jump at exact crossing points (inner silhouettes, e.g. a waterline) */
    readonly inner: any;
    readonly sizeX: any;
    readonly sizeY: any;
    readonly focalX: any;
    readonly focalY: any;
    /**
     * a: the node buffers as storage attributes (zA, zB, n, silA, silB), raw: the sphere depth as a
     * three.js texture (r32float), gw × gh nodes.
     */
    constructor(a: Record<string, StorageBufferAttribute>, raw: Texture, gw: number, gh: number);
}
/**
 * The bake (surface.ts BAKE_WGSL): one TSL compute invocation per mesh vertex runs the mesh vertex
 * logic of SSM_MESH_WGSL (inner cells, inner silhouettes, marching-squares outer silhouettes) and
 * writes tank-space positions and normals plus the averaged thickness into the mesh's attributes.
 * Point lists are unrolled into variables (TSL has no dynamically indexed local arrays here).
 */
export declare function buildBake(S: TslSsm, a: Record<string, StorageBufferAttribute>, gw: number, gh: number, out: {
    pos: StorageBufferAttribute;
    nrm: StorageBufferAttribute;
    capacity: number;
}, thick: Texture, U: {
    proj: any;
    invView: any;
    sil: any;
    nVerts: any;
}): any;
