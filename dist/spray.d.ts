import { Sprite, Vector3 } from 'three/webgpu';
import type { SpriteNodeMaterial as SpriteMat } from 'three/webgpu';
import type { FluidSurface } from './surface';
import type { FluidSimulation } from './simulation';
/**
 * Spray (the app's vsSpray/fsSpray, shaders/render.ts): isolated particles, whose density ratio is
 * below `threshold`, are not part of the surface; they are drawn as small soft droplets. Sparser
 * ones are fainter, so lone stragglers read as fine mist. A droplet at or behind the water's front
 * is a straggler of the sheet and is hidden; the scene hides the rest by the depth test.
 * Add it next to the FluidSurface (in the same frame).
 */
export declare class FluidSpray extends Sprite {
    material: SpriteMat;
    /** droplet colour (linear) */
    readonly color: {
        value: Vector3;
    };
    /** overall opacity scale (1 = the app's 0.2 … 0.6) */
    readonly opacity: {
        value: number;
    };
    /** droplet size relative to the particle's render radius (app 0.45) */
    readonly size: {
        value: number;
    };
    /** sun direction in world space (towards the sun), for the droplets' soft shading */
    readonly sun: {
        value: Vector3;
    };
    /** threshold: density ratio below which a particle is spray (the surface passes use 0.3) */
    constructor(fluid: FluidSimulation, surface: FluidSurface, radiusRel?: number, threshold?: number);
}
