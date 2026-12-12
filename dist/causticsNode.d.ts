import type { Object3D, Texture, WebGPURenderer } from 'three/webgpu';
import type { Node } from 'three/webgpu';
import { Caustics } from './caustics';
import type { FluidSimulation } from './simulation';
import type { Profiler } from './profiler';
type V3 = [number, number, number];
/**
 * Photon-splat caustics (app `caus=2`; web/src/caustics.ts, unchanged) on the tank floor.
 * The map is copied into a three.js texture each frame; `factor(positionWorld)` gives the relative
 * irradiance (1 = unchanged) for any receiver material:
 *   floorMaterial.colorNode = color(0x777766).mul(caustics.factor(positionWorld));
 * The light can come from any direction above the horizon, in tank space; change it any frame with
 * `setLightDirection(v)` or follow a DirectionalLight with `followLight(light)`. A direction that
 * can't be used (light from below) warns once and turns the caustics off until a usable one is set.
 */
export declare class FluidCaustics {
    private renderer;
    private fluid;
    readonly caustics: Caustics;
    /** the caustic map: the caustics' own render target texture, or a DataTexture copied into each frame (WGSL solver) */
    readonly map: Texture;
    /** 0 off … 1 full */
    strength: import("three/webgpu").UniformNode<"float", number>;
    /**
     * weak caustics fade out: brightness changes smaller than this (relative, e.g. 0.3 = ±30%) are
     * faded to none, so settled water's faint ripple bands vanish and the focused light of moving
     * water stays. 0 turns it off.
     */
    calm: import("three/webgpu").UniformNode<"float", number>;
    enabled: boolean;
    /** optional GPU timing (benchmarks): 'caustics.depth', 'caustics.nodes' (the splat pass is untimed) */
    profiler?: Profiler;
    private toTank;
    private light;
    private usable;
    private warned;
    /** a DirectionalLight (or any light with a target) to follow each update(); see followLight */
    private follow?;
    private flip;
    private target?;
    /** 2 = photon splats (the default), 1 = caustic mesh */
    mode: 1 | 2;
    constructor(renderer: WebGPURenderer, fluid: FluidSimulation, lightDir?: V3);
    /**
     * Direction towards the light in tank space (the tank's own frame; world space for an unrotated
     * tank). Cheap: call it every frame if the light moves. Returns false (with one warning) when the
     * direction can't be used; the caustics are then off until a usable direction is set.
     */
    setLightDirection(dir: V3 | {
        x: number;
        y: number;
        z: number;
    }): boolean;
    /**
     * Follow a light's direction each update(). Only the direction is used, never the position:
     * for a DirectionalLight (or any light with a target) it is position − target, in world space,
     * turned into tank space; for any other Object3D its world position seen from the world origin.
     * Moving light and target together changes nothing. Pass null to stop.
     */
    followLight(light: (Object3D & {
        target?: Object3D;
    }) | null): this;
    /** a world position in tank space (TSL) */
    tankPosition(positionWorld: Node): Node<"vec3">;
    /** tank position mirrored like the caustic map (the light seen from +x, +z) */
    private mapPosition;
    /** relative irradiance at a world position: the floor inside the tank footprint, else 1 */
    /** 1 where `factor` applies (tank floor footprint), else 0; for debugging */
    insideNode(positionWorld: Node): Node<"float">;
    /**
     * Relative irradiance (1 = unchanged) at a world position. receiver 'floor': the tank floor;
     * 'wallX0' / 'wallZ0': the x / z wall the light falls on (x = 0 for light from +x, x = box.x for
     * light from −x; elsewhere 1).
     */
    factor(positionWorld: Node, receiver?: 'floor' | 'wallX0' | 'wallZ0'): Node<"float">;
    /** Call once per frame after `fluid.step()` (the frame is FluidSimulation.frame). */
    update(frame?: Object3D | null): void;
}
export {};
