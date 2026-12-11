import { OrthographicCamera, Scene } from 'three/webgpu';
import type { StorageBufferAttribute } from 'three/webgpu';
/** an off-screen camera: the materials' vertex nodes set clip space themselves */
export declare const passCamera: OrthographicCamera;
/** sphere depth (r32float + depth32float) and thickness (r16float, additive) of the particles */
export declare class SpriteScenes {
    readonly view: any;
    readonly proj: any;
    readonly radius: any;
    readonly spray: any;
    readonly depthScene: Scene<import("three/webgpu").Object3DEventMap>;
    readonly thickScene: Scene<import("three/webgpu").Object3DEventMap>;
    private geo;
    constructor(pos: StorageBufferAttribute, n: number);
}
/** caustics: light depth map (depth only) and photon splats (additive into the floor map) */
export declare class CausticScenes {
    readonly L: any;
    readonly u: any;
    readonly v: any;
    readonly box: any;
    readonly o: any;
    readonly ext: any;
    readonly fsize: any;
    readonly radius: any;
    readonly sMax: any;
    readonly sRange: any;
    readonly spray: any;
    readonly splat: any;
    /** mirror the particles in x / z (1) so the light always comes from +x, +z (see Caustics.setLight) */
    readonly flip: any;
    readonly nx: any;
    readonly ny: any;
    readonly depthScene: Scene<import("three/webgpu").Object3DEventMap>;
    readonly splatScene: Scene<import("three/webgpu").Object3DEventMap>;
    readonly meshScene: Scene<import("three/webgpu").Object3DEventMap>;
    constructor(pos: StorageBufferAttribute, n: number, zs: StorageBufferAttribute, hitsAttr: StorageBufferAttribute, nodes: [number, number]);
}
