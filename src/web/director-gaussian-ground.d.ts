export interface GaussianHeightField{originX:number;originZ:number;cellSize:number;cols:number;rows:number;heights:Float32Array;mask:Uint8Array;binHeight:number;sourcePointCount:number;sampledPointCount:number}
export const GROUND_MAX_CENTERS:number,GROUND_MAX_CELLS:number,GROUND_CELL:number;
export const GROUND_STATUS_TEXT:Record<'idle'|'building'|'ready'|'failed',string>;
export function buildHeightField(centers:ArrayLike<number>,options?:{maxCells?:number;preferredCellSize?:number;sourcePointCount?:number}):GaussianHeightField;
export function groundHeightAt(field:GaussianHeightField|null|undefined,x:number,z:number):number|null;
export function groundHitFromRay(field:GaussianHeightField|null|undefined,origin:ArrayLike<number>,direction:ArrayLike<number>):[number,number,number]|null;
export function groundDebugSurface(field:GaussianHeightField):{positions:Float32Array;colors:Float32Array;index:Uint32Array};
