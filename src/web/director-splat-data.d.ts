export const MAX_SPLATS:number;
export interface SplatData {shDirectionMatrix?:number[];spzExtensions?:{coordinateSystem?:number;safeOrbit?:{elevationMin:number;elevationMax:number;radiusMin:number}};count:number;shDegree:number;sh:Float32Array;shBase:Float32Array;positions:Float32Array;scales:Float32Array;rotations:Float32Array;colors:Float32Array;min:number[];max:number[];}
export function decodeSplats(buffer:ArrayBuffer|SharedArrayBuffer,format:string):SplatData;

export function decodeSplatFile(buffer:ArrayBuffer,format:string):Promise<SplatData>;
export function gaussianPlyHeaderProblem(text:string):string;
