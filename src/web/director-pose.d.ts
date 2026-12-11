export const jointNames: string[];
export function jointRotation(joints: Record<string, number> | undefined, pose: string | undefined, name: string, angles?: Record<string, number[]>): number[];
type JointPose = { joints?: Record<string, number>; pose?: string; jointAngles?: Record<string, number[]> };
export function interpolateJoints(object: JointPose, a: JointPose, b: JointPose, f: number): Record<string, number[]>;
export function solveLimb(y: number, z: number, upper: number, lower: number, bend?: number): { upper: number; lower: number; clamped: boolean };
export function solveLimb3D(x:number,y:number,z:number,upper:number,lower:number,bend?:number): {upper:number[];lower:number[];clamped:boolean};
