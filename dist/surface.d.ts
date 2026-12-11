import { Mesh, BufferGeometry, type Texture } from 'three/webgpu';
import { SpriteScenes } from './tslRaster';
import type { Camera, NodeMaterial, WebGPURenderer } from 'three/webgpu';
import type { Node } from 'three/webgpu';
import { ScreenSpaceMesh } from './ssm';
import type { FluidSimulation } from './simulation';
import type { Profiler } from './profiler';
export interface FluidSurfaceOptions {
    /** render radius in particle spacings (app `r`, 0.6) */
    radiusRel?: number;
    /** node spacing in px at 720p (app `ssc`, 4) */
    cellPx720?: number;
    color?: number;
    /** absorption per metre (r, g, b); the app's water is (11.25, 4, 2.25) */
    absorption?: [number, number, number];
    /**
     * 'tsl' (default with the TSL solver): the screen-space mesh node passes run as TSL compute
     * (tslSsm.ts), the particle passes as three.js scenes (tslRaster.ts): no three.js internals.
     * 'wgsl': all surface passes in WGSL (the reference). 'both': build both, run TSL (switch with
     * tslPasses / tslRaster). 'wgsl' and 'both' need FluidSimulation.create({ wgslPasses: true }).
     */
    passes?: 'tsl' | 'wgsl' | 'both';
    /**
     * the default water: 'app' (default) the app's screen-space shading (FluidWaterMaterial:
     * refraction offset, Beer–Lambert absorption, Fresnel sky reflection); 'physical' three.js's
     * transmissive MeshPhysicalNodeMaterial (the 0.1 default)
     */
    water?: 'app' | 'physical';
    /** a material to use in place of the default water (see FluidSurface.setMaterial) */
    material?: NodeMaterial;
    /** node overrides, applied now and again whenever the mesh is reallocated (see FluidSurface.look) */
    look?: FluidLook;
}
/** Per-vertex values of the water surface, as TSL nodes, for use in your own material nodes. */
export interface FluidSurfaceInputs {
    /** measured water thickness through the pixel, in metres, times thicknessScale */
    thickness: Node<'float'>;
    /** the raw measured thickness, in metres */
    thicknessRaw: Node<'float'>;
    /** surface normal in view space */
    normalView: Node<'vec3'>;
    /** vertex position in the tank's (the surface's parent's) space */
    positionTank: Node<'vec3'>;
}
/**
 * Sets material nodes from the surface's inputs: (inputs, material) => void. Assign any node
 * of the material (colorNode, emissiveNode, opacityNode, roughnessNode, envNode, ...). The library
 * owns positionNode and normalNode; it sets thicknessNode to inputs.thickness before calling you.
 */
export type FluidLook = (inputs: FluidSurfaceInputs, material: NodeMaterial) => void;
/**
 * The screen-space mesh (Müller et al. 2007; app `surf=3`) as a three.js mesh. Before three.js
 * draws it (onBeforeRender), it renders the particles' sphere depth into its own target, runs the
 * node passes of web/src/ssm.ts and bakes the mesh vertices. The mesh is then an ordinary
 * transparent three.js mesh: depth-tested against the scene, lit and refracting with three.js's
 * own physical material. Add it to the same parent as the tank (it is in tank space).
 */
export declare class FluidSurface extends Mesh<BufferGeometry, NodeMaterial> {
    private renderer;
    private fluid;
    readonly ssm: ScreenSpaceMesh;
    radiusRel: number;
    /** multiplies the measured water thickness (the absorption) */
    thicknessScale: import("three/webgpu").UniformNode<"float", number>;
    /** the current per-vertex inputs (recreated when the mesh grows: use look() to stay in step) */
    inputs: FluidSurfaceInputs;
    private lookFn?;
    /** optional GPU timing (benchmarks): 'surface.depth', 'surface.nodes', 'surface.bake' */
    profiler?: Profiler;
    private device;
    /** whether the WGSL reference passes exist (passes 'wgsl' or 'both') */
    readonly wgsl: boolean;
    private camBuf;
    private camData;
    private pDepth;
    private bgDepth;
    private bgThick;
    private pBake;
    private pThick;
    private thick?;
    private nBuf;
    private raw?;
    private zbuf?;
    private w;
    private h;
    private verts;
    private capacity;
    private posAttr?;
    private nrmAttr?;
    private bgBake?;
    private size;
    /** the particles' front-most linear eye depth per pixel (0 = no water), for FluidFoam; updated each frame */
    depthTexture: Texture;
    private m;
    private clearTmp;
    private tslBake?;
    private uProj;
    private uInvView;
    private uSil;
    private uNVerts;
    /** whether the node passes run in TSL (see FluidSurfaceOptions.passes); switchable at run time */
    tslPasses: boolean;
    private rawRT?;
    private thickRT?;
    /** TSL raster passes (sphere depth, thickness) as three.js scenes; see tslRaster.ts */
    sprites?: SpriteScenes;
    /** run the particle depth/thickness passes as three.js scenes (else the WGSL pipelines) */
    tslRaster: boolean;
    constructor(renderer: WebGPURenderer, fluid: FluidSimulation, o?: FluidSurfaceOptions);
    private initVertices;
    private resize;
    private allocVertices;
    private applyNodes;
    /**
     * Customises the water with TSL: fn(inputs, material) sets material nodes from the surface's
     * per-vertex inputs. It runs now and again whenever the mesh is reallocated. Pass undefined to
     * stop; nodes fn already set stay until you clear them.
     */
    look(fn?: FluidLook): this;
    /**
     * Replaces the water's material with any NodeMaterial (an opaque MeshStandardNodeMaterial for
     * slime, a MeshBasicNodeMaterial for a flat look, ...). The surface keeps driving its position,
     * normal and (for physical materials) thickness nodes. A look belongs to its material: the
     * new one gets the look passed here (or none), not the previous material's.
     */
    setMaterial(m: NodeMaterial, look?: FluidLook): this;
    /**
     * Colour by depth: water `metres` thick gets the full colour (the app's deep-tank blue at 0.4 m).
     * Sets the absorption to hue / metres per metre; hue defaults to the app's (4.5, 1.6, 0.9). Use
     * it for shallow water: 16 cm over pale stone wants setColorDepth(0.16) or so.
     */
    setColorDepth(metres: number, hue?: [number, number, number]): this;
    /** absorption per metre of thickness (r, g, b): transmittance exp(-absorption × thickness), on the default water (either kind) */
    setAbsorption(r: number, g: number, b: number): this;
    private gpuBuffer;
    /** called after the targets were reallocated (FluidFoam rebinds the depth texture) */
    onResize?: () => void;
    /**
     * Cameras that run the screen-space passes. null (default): every camera except CubeCamera faces
     * (reflection / light probes). Other cameras draw the last mesh as it is: it lives in tank space,
     * so it still looks right from nearby views, just a frame old and shaped for the main view.
     * Set e.g. `surface.cameras = [camera]` when you render the scene from other cameras too.
     */
    cameras: Camera[] | null;
    /** whether this camera runs the passes (see `cameras`) */
    runsPasses(camera: Camera): boolean;
    onBeforeRender: (_r: unknown, _s: unknown, camera: Camera) => void;
    /** Runs the per-camera passes. Called by three.js before drawing the mesh. */
    update(camera: Camera): void;
}
