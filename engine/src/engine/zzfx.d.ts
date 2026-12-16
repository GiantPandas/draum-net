declare module "zzfx" {
  export const ZZFX: {
    volume: number;
    sampleRate: number;
    buildSamples(...parameters: (number | undefined)[]): number[];
  };
  export function zzfx(...parameters: (number | undefined)[]): AudioBufferSourceNode;
}
