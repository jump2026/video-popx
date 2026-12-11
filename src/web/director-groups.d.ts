export function objectMatrix(o: any): number[];
export function groupMemberCounts(objects: any[]): Map<string, number>;
export function nextGroupName(objects: any[]): string;
export function dissolveGroup(objects: any[], id: string): any[];
export function dissolveSmallGroups(objects: any[]): { objects: any[]; dissolved: string[] };
export function worldTransform(objects: any[], o: any): { position: number[]; rotation: number[]; scale: number[] };
