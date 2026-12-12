import { MeshBasicNodeMaterial } from 'three/webgpu';
import type { FluidSurfaceInputs } from './surface';
/** the app's analytic sky (display values): horizon to zenith, ground below, and a sun */
export declare function appSky(d: any, sun: any): any;
/**
 * Screen-space water after the app. Tune it with the uniforms; replace the sky with `sky`
 * (a function of the world reflection direction returning a display-space colour).
 */
export declare class FluidWaterMaterial extends MeshBasicNodeMaterial {
    readonly isFluidWaterMaterial = true;
    /** absorption per metre of thickness (r, g, b); the app's (4.5, 1.6, 0.9) × 2.5 */
    absorption: any;
    /** in-scattered colour where the water is thick (display values) */
    scatter: any;
    /** refraction offset in screen heights per metre of thickness (app 0.06) */
    refraction: any;
    /** sun direction in world space (towards the sun), for the highlight and the default sky */
    sun: any;
    /**
     * calm surfaces (degrees): where the surface normal is within this angle of straight up, it is
     * eased towards up, so the small ripples of settled water stop bending the floor and the
     * highlights; steeper waves are untouched. 0 turns it off.
     */
    calm: any;
    /** reflected environment: (direction in world) => display-space colour; default: the app's sky */
    sky?: (dir: any, sun: any) => any;
    constructor();
    /** builds the colour from the surface's per-vertex inputs (FluidSurface calls this) */
    setInputs(inputs: FluidSurfaceInputs): void;
}
