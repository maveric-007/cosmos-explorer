// Physical navigation coordinates, independent of compressed rendering units.
export const AU_PER_LY = 63241.07708426628;
export const LY_PER_KPC = 3261.563777167433;
export const AU_PER_KPC = AU_PER_LY * LY_PER_KPC;
const knots = [[0,1],[20,1000],[40,100*AU_PER_LY],[58,100000*AU_PER_LY],[79,100000000*AU_PER_LY],[100,46e9*AU_PER_LY]];
// Continuous logarithmic navigation radius, not a claim about rendered distances.
export function navigationRadiusAU(scale) {
 if (!Number.isFinite(scale)) throw new RangeError('Finite scale required');
 const x=Math.max(0,Math.min(100,scale));
 const i=knots.findIndex(([v])=>v>=x);
 if(i===0)return knots[0][1];
 const [a,p]=knots[i-1], [b,q]=knots[i];
 return Math.exp(Math.log(p)+(Math.log(q)-Math.log(p))*(x-a)/(b-a));
}
export function solarObserverAU(sunKpc, offsetAU={x:0,y:0,z:0}) {
 return ['x','y','z'].map(k=>sunKpc[k]*AU_PER_KPC+offsetAU[k]);
}
