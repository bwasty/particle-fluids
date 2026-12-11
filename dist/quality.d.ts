import type { FluidFoam } from './foam';
import type { FluidCaustics } from './causticsNode';
export interface QualityStep {
    name: string;
    apply(): void;
}
export declare class FluidQuality {
    private steps;
    private refreshMs;
    /** what was turned down so far */
    readonly log: string[];
    private intervals;
    private last;
    private windowStart;
    private start;
    private bad;
    stats: {
        refreshMs: number;
        missed: number;
        median: number;
    };
    constructor(steps: QualityStep[], refreshMs: number);
    /** The app's order: foam off, caustics off, then `onFewerParticles` (e.g. recreate the simulation with half). */
    static defaultSteps(o: {
        foam?: FluidFoam;
        caustics?: FluidCaustics;
        onFewerParticles?: () => void;
    }): QualityStep[];
    /** The display's frame time, from idle animation frames (call before the simulation starts). */
    static measureRefresh(frames?: number): Promise<number>;
    /** call once per animation frame */
    tick(now: number): void;
    private stepDown;
}
