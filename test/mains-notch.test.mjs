import { bassoonSignal, loadProcessor } from './lib/yin-harness.mjs';
const SR = 48000;

function bq(type, fc, sr, Q) {
  const w0 = 2*Math.PI*fc/sr, cw = Math.cos(w0), sw = Math.sin(w0), alpha = sw/(2*Q);
  let b0,b1,b2;
  const a0 = 1+alpha, a1 = -2*cw, a2 = 1-alpha;
  if (type==='lowpass'){ b0=(1-cw)/2; b1=1-cw; b2=(1-cw)/2; }
  else if (type==='highpass'){ b0=(1+cw)/2; b1=-(1+cw); b2=(1+cw)/2; }
  else { b0=1; b1=-2*cw; b2=1; }                       // notch
  return { b0:b0/a0,b1:b1/a0,b2:b2/a0,a1:a1/a0,a2:a2/a0,x1:0,x2:0,y1:0,y2:0 };
}
const run=(s,x)=>{const y=s.b0*x+s.b1*s.x1+s.b2*s.x2-s.a1*s.y1-s.a2*s.y2;s.x2=s.x1;s.x1=x;s.y2=s.y1;s.y1=y;return y;};

// Candidate input chain: HP30 -> notch50(Q=8) -> LP3400 x3
function chain(){ return [bq('highpass',30,SR,0.707), bq('notch',50,SR,8),
                          bq('lowpass',3400,SR,0.707), bq('lowpass',3400,SR,0.707), bq('lowpass',3400,SR,0.707)]; }

function feed(sig, useNotch){
  const proc = loadProcessor(SR);
  const c = chain().filter(f => useNotch || f !== undefined);
  const filters = useNotch ? chain() : chain().filter((_,i)=>i!==1);
  const out=[]; const Q=128;
  for(let off=0; off+Q<=sig.length; off+=Q){
    const q=new Float32Array(Q);
    for(let i=0;i<Q;i++){ let v=sig[off+i]; for(const f of filters) v=run(f,v); q[i]=v; }
    proc.process([[q]]);
    while(proc.port.out.length){ const m=proc.port.out.shift(); if(m.type==='pitch') out.push(m); }
  }
  return out.slice(3);
}

// 1. Does the notch kill the hum false positive?
let r=7; const rnd=()=>{r=(r*1103515245+12345)&0x7fffffff;return r/0x7fffffff*2-1;};
const n=Math.floor(SR*0.9); const room=new Float32Array(n);
for(let i=0;i<n;i++) room[i]=rnd()*0.02 + 0.01*Math.sin(2*Math.PI*50*i/SR);
for (const useNotch of [false,true]){
  const res=feed(room,useNotch); const v=res.filter(x=>x.freq>0);
  console.log(`hum+hiss  notch=${String(useNotch).padEnd(5)} voiced ${v.length}/${res.length}  rms ${res[0].rms.toFixed(5)}  medConf ${res.map(x=>x.confidence).sort((a,b)=>a-b)[Math.floor(res.length/2)].toFixed(3)}${v.length?'  median '+v.map(x=>x.freq).sort((a,b)=>a-b)[Math.floor(v.length/2)].toFixed(1)+' Hz':''}`);
}

// 2. Does the notch harm the lowest notes?
console.log('');
for (const [name,f0] of [['Bb1',58.27],['B1',61.74],['C2',65.41],['G2',98.0]]){
  for (const useNotch of [false,true]){
    const sig=bassoonSignal(f0,SR,0.9,{micHighpass:70,noise:0.01});
    const res=feed(sig,useNotch); const v=res.filter(x=>x.freq>0);
    const med=v.length? v.map(x=>x.freq).sort((a,b)=>a-b)[Math.floor(v.length/2)]:0;
    console.log(`${name.padEnd(4)} notch=${String(useNotch).padEnd(5)} ${med?med.toFixed(3)+' Hz  err '+(1200*Math.log2(med/f0)).toFixed(2)+'c':'NONE'}  rms ${res[0].rms.toFixed(4)}  voiced ${v.length}/${res.length}`);
  }
}

// 3. Hum RIDING ON a real note (worst case: playing quietly near mains hum)
console.log('');
for (const useNotch of [false,true]){
  const sig=bassoonSignal(58.27,SR,0.9,{micHighpass:70,noise:0.005});
  for(let i=0;i<sig.length;i++) sig[i]=sig[i]*0.15 + 0.02*Math.sin(2*Math.PI*50*i/SR);
  const res=feed(sig,useNotch); const v=res.filter(x=>x.freq>0);
  const med=v.length? v.map(x=>x.freq).sort((a,b)=>a-b)[Math.floor(v.length/2)]:0;
  console.log(`quiet Bb1 + strong hum  notch=${String(useNotch).padEnd(5)} ${med?med.toFixed(3)+' Hz  err '+(1200*Math.log2(med/58.27)).toFixed(1)+'c':'NONE'}  voiced ${v.length}/${res.length}`);
}
