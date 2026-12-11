import type {SplatData} from './director-splat-data.js';
export function shBasis(x:number,y:number,z:number,degree:number,out?:Float64Array):Float64Array;
export function evaluateSplatColor(data:SplatData,index:number,direction:number[],out?:Float64Array,basis?:Float64Array):Float64Array;
