import { Sprite } from 'three/webgpu';
import type { Node, SpriteNodeMaterial as SpriteMat } from 'three/webgpu';
import type { FluidSurface } from './surface';
import type { FluidSimulation } from './simulation';
/** Per-sprite values of the foam, as TSL nodes, for FluidFoam.look(). */
export interface FluidFoamInputs {
    /** foam amount after the app's fades (0..1): near the free surface, not spray */
    amount: Node<'float'>;
    /** the solver's raw foam value per particle */
    foamRaw: Node<'float'>;
    /** density ratio per particle (1 = bulk, < 0.3 = spray) */
    density: Node<'float'>;
    /** 0..1, fades the sprite out where it lies under the water's front */
    visibility: Node<'float'>;
    /** soft round falloff across the sprite (1 at the centre, 0 at the rim) */
    falloff: Node<'float'>;
    /** particle position in tank space */
    positionTank: Node<'vec3'>;
}
/** Sets sprite material nodes (colorNode, opacityNode, blending, ...) from the foam's inputs. */
export type FluidFoamLook = (inputs: FluidFoamInputs, material: SpriteMat) => void;
/**
 * Foam (app `foam=1`): particles with a foam amount, near the free surface, drawn as soft white
 * sprites. The fade terms are those of the app's vsFoam/fsFoam (shaders/render.ts). The app hides
 * foam below the surface with its raw fluid depth; here the sprite is pulled 1.5 radii towards the
 * camera instead and three.js's depth test does the rest. Add it next to the FluidSurface.
 */
export declare class FluidFoam extends Sprite {
    /** the foam's TSL inputs; stable for the foam's lifetime */
    readonly inputs: FluidFoamInputs;
    material: SpriteMat;
    constructor(fluid: FluidSimulation, surface: FluidSurface, radiusRel?: number);
    /**
     * Customises the foam with TSL. The defaults (white, additive, 35 % peak opacity) are set first,
     * then fn(inputs, material) may replace any of them. look() with no argument restores the defaults.
     */
    look(fn?: FluidFoamLook): this;
}
