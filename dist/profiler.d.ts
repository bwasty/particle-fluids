/**
 * Per-pass GPU timing with timestamp queries. Each labelled pass gets a begin/end pair; a label
 * can occur several times per frame (e.g. a sim kernel per substep), and its times are summed.
 *
 *   prof.beginFrame();  …  pass = enc.beginComputePass({ timestampWrites: prof.slot('sim.lambda') });
 *   prof.resolve(enc);  submit;  await prof.read();  prof.last → { 'sim.lambda': ms, … }
 */
export declare class Profiler {
    readonly capacity: number;
    private qs;
    private resolveBuf;
    private readBuf;
    private labels;
    private copiedLabels;
    private busy;
    /** ms per label for the most recently read frame */
    last: Record<string, number>;
    constructor(device: GPUDevice, maxPasses?: number);
    beginFrame(): void;
    /** timestampWrites for one pass (undefined once the query set is full) */
    slot(label: string): GPUComputePassTimestampWrites | undefined;
    resolve(enc: GPUCommandEncoder): void;
    /** Map the frame resolved last; resolves true when `last` was updated (false if nothing was copied). */
    read(): Promise<boolean>;
}
