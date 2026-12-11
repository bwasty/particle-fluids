import type { ComputeNode, StorageBufferAttribute, Texture } from 'three/webgpu';
export declare class TslCaustics {
    readonly kernels: Record<string, ComputeNode>;
    readonly L: any;
    readonly u: any;
    readonly v: any;
    readonly box: any;
    readonly o: any;
    readonly ext: any;
    readonly lsize: any;
    readonly radius: any;
    readonly sMax: any;
    readonly sRange: any;
    readonly cell: any;
    readonly jump: any;
    readonly eta: any;
    readonly nx: any;
    readonly ny: any;
    constructor(a: Record<string, StorageBufferAttribute>, depth: Texture, nodes: [number, number]);
}
