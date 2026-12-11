// Real spherical harmonics in the standard 3DGS PLY ordering (channel-major f_rest).
export function shBasis(x,y,z,degree,out=new Float64Array(15)){
 out[0]=-.4886025119029199*y;out[1]=.4886025119029199*z;out[2]=-.4886025119029199*x;
 if(degree<2)return out;
 const xx=x*x,yy=y*y,zz=z*z;
 out[3]=1.0925484305920792*x*y;out[4]=-1.0925484305920792*y*z;out[5]=.31539156525252005*(2*zz-xx-yy);out[6]=-1.0925484305920792*x*z;out[7]=.5462742152960396*(xx-yy);
 if(degree<3)return out;
 out[8]=-.5900435899266435*y*(3*xx-yy);out[9]=2.890611442640554*x*y*z;out[10]=-.4570457994644658*y*(4*zz-xx-yy);out[11]=.3731763325901154*z*(2*zz-3*xx-3*yy);out[12]=-.4570457994644658*x*(4*zz-xx-yy);out[13]=1.445305721320277*z*(xx-yy);out[14]=-.5900435899266435*x*(xx-3*yy);
 return out;
}
export function evaluateSplatColor(data,index,direction,out=new Float64Array(3),basis=new Float64Array(15)){
 let n=data.shDegree?((data.shDegree+1)**2-1):0,length=Math.hypot(...direction),x=length?direction[0]/length:0,y=length?direction[1]/length:0,z=length?direction[2]/length:1;
 if(data.shDirectionMatrix){const m=data.shDirectionMatrix,a=x,b=y,c=z;x=m[0]*a+m[3]*b+m[6]*c;y=m[1]*a+m[4]*b+m[7]*c;z=m[2]*a+m[5]*b+m[8]*c;}
 if(n)shBasis(x,y,z,data.shDegree,basis);
 for(let c=0;c<3;c++){let value=data.shBase?data.shBase[index*3+c]:data.colors[index*4+c];for(let k=0;k<n;k++)value+=data.sh[index*n*3+c*n+k]*basis[k];out[c]=Math.max(0,Math.min(1,value));}
 return out;
}
