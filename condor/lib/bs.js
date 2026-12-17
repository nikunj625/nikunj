// --- Black-Scholes helpers ---
const N = x => { // standard normal CDF (Abramowitz-Stegun)
  const a1=0.254829592,a2=-0.284496736,a3=1.421413741,a4=-1.453152027,a5=1.061405429,p=0.3275911;
  const s = x<0?-1:1; x=Math.abs(x)/Math.SQRT2;
  const t=1/(1+p*x); const y=1-(((((a5*t+a4)*t)+a3)*t+a2)*t+a1)*t*Math.exp(-x*x);
  return 0.5*(1+s*y);
};
const Ninv = p => { // inverse normal (Acklam)
  const a=[-3.969683028665376e+01,2.209460984245205e+02,-2.759285104469687e+02,1.383577518672690e+02,-3.066479806614716e+01,2.506628277459239e+00];
  const b=[-5.447609879822406e+01,1.615858368580409e+02,-1.556989798598866e+02,6.680131188771972e+01,-1.328068155288572e+01];
  const c=[-7.784894002430293e-03,-3.223964580411365e-01,-2.400758277161838e+00,-2.549732539343734e+00,4.374664141464968e+00,2.938163982698783e+00];
  const d=[7.784695709041462e-03,3.224671290700398e-01,2.445134137142996e+00,3.754408661907416e+00];
  const pl=0.02425; let q,r;
  if(p<pl){q=Math.sqrt(-2*Math.log(p));return (((((c[0]*q+c[1])*q+c[2])*q+c[3])*q+c[4])*q+c[5])/((((d[0]*q+d[1])*q+d[2])*q+d[3])*q+1);}
  if(p>1-pl){q=Math.sqrt(-2*Math.log(1-p));return -(((((c[0]*q+c[1])*q+c[2])*q+c[3])*q+c[4])*q+c[5])/((((d[0]*q+d[1])*q+d[2])*q+d[3])*q+1);}
  q=p-0.5;r=q*q;
  return (((((a[0]*r+a[1])*r+a[2])*r+a[3])*r+a[4])*r+a[5])*q/(((((b[0]*r+b[1])*r+b[2])*r+b[3])*r+b[4])*r+1);
};
const d1f=(S,K,T,s,r)=>(Math.log(S/K)+(r+s*s/2)*T)/(s*Math.sqrt(T));
function price(S,K,T,s,r,type){
  if(T<=1e-9) return type==='c'?Math.max(S-K,0):Math.max(K-S,0);
  const D1=d1f(S,K,T,s,r), D2=D1-s*Math.sqrt(T), disc=Math.exp(-r*T);
  return type==='c' ? S*N(D1)-K*disc*N(D2) : K*disc*N(-D2)-S*N(-D1);
}
const delta=(S,K,T,s,r,type)=>{ if(T<=1e-9) return type==='c'?(S>K?1:0):(S<K?-1:0);
  const D1=d1f(S,K,T,s,r); return type==='c'?N(D1):N(D1)-1; };
// strike for a target |delta|
function strikeFor(S,T,s,r,type,tgt){
  const D1 = type==='c' ? Ninv(tgt) : Ninv(1-tgt);   // call: N(d1)=tgt ; put: N(d1)=1-tgt
  const K = S*Math.exp((r+s*s/2)*T - D1*s*Math.sqrt(T));
  return Math.round(K/50)*50;
}
// index level at which a leg's |delta| reaches `lvl` (bisection)
function breachLevel(K,T,s,r,type,lvl){
  let lo=K*0.80, hi=K*1.20;
  for(let i=0;i<60;i++){ const m=(lo+hi)/2; const dd=Math.abs(delta(m,K,T,s,r,type));
    if(type==='c'){ if(dd<lvl) lo=m; else hi=m; } else { if(dd<lvl) hi=m; else lo=m; } }
  return (lo+hi)/2;
}
module.exports={N,Ninv,price,delta,strikeFor,breachLevel};
