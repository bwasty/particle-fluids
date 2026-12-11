import { InstancedBufferGeometry, Mesh, MeshPhysicalNodeMaterial } from 'three/webgpu';
import type { FluidSimulation } from './simulation';
/**
 * The simplest surface: one small lit sphere per particle, drawn by three.js itself, so depth,
 * lights, shadows and sorting against the scene are three.js's. A debug and low-tier fallback,
 * not the liquid look; that is the screen-space mesh (DESIGN.md, "Rendering").
 */
export declare class FluidSpheres extends Mesh<InstancedBufferGeometry, MeshPhysicalNodeMaterial> {
    constructor(fluid: FluidSimulation, radiusRel?: number, detail?: number);
}
