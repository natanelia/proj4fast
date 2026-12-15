/*!
MIT License

Copyright (c) 2026 natanelia

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
function e(e,t,n,r,i,a,o){let s=16;for(let c=n>>>0;c<r;){let n=Math.min(s,r-c),l=new Float64Array(t,c,n/8);if(o(l,l),c+=n,c===r)break;let u=e(c,c,r,i,a)>>>0;s=u===c?240:16,c=u}}let t,n,r,i,a,o,s;async function c(){try{let{createTransform:e}=await import(`./proj4fast.js`),{from:t,to:n,exact:r,enforceAxis:i}=o;s=e(t,n,{exact:r,enforceAxis:i})}catch{s=null}return!!s}self.onmessage=async({data:l})=>{try{if(l.module){let e=l.memory??new WebAssembly.Memory({initial:2,maximum:2});t=new WebAssembly.Instance(l.module,{env:{memory:e}}).exports,i=l.offset,l.memory?(a=e.buffer,n=new Int32Array(e.buffer,l.cursor,1)):(new Float64Array(e.buffer,0,l.coefficients.length).set(l.coefficients),r=new Float64Array(e.buffer,i)),self.postMessage(null);return}if(l.prepare){o=l.prepare,s=void 0,self.postMessage({prepared:!!o.utm||await c()});return}let{end:u,chunk:d}=l,f=l.general&&o.utm,{meridian:p,north:m}=f||l,h=f?l.inverse!==f.reversed:l.inverse,g=f?h?t.inverseChecked:t.forwardChecked:h?t.inverse:t.forward,_=l.general&&!f&&(l.inverse?s.inverseBatch:s.forwardBatch),v;async function y(t,n,r,i){if(s===void 0&&await c(),s){let i=l.inverse?s.inverseBatch:s.forwardBatch;e(g,t,n,r,p,m,i)}else v??(v=[]),v.push([i,i+(r-n)/8])}if(n){for(;;){let e=Atomics.add(n,0,d)>>>0;if(e>=u)break;let t=Math.min(u,e+d);if(_)_(new Float64Array(a,e,(t-e)/8));else{let n=g(e,e,t,p,m)>>>0;f&&n!==t&&await y(a,n,t,(n-i)/8)}}self.postMessage(v?{deferred:v}:null)}else{let{buffer:e,length:t,start:n}=l,a=new Float64Array(e,0,t);if(_)_(a);else for(let e=0;e<t;e+=r.length){let t=a.subarray(e,e+r.length);r.set(t);let o=i+t.byteLength,s=g(i,i,o,p,m);f&&s!==o&&await y(r.buffer,s,o,n+e+(s-i)/8),a.set(t.length===r.length?r:r.subarray(0,t.length),e)}self.postMessage({buffer:e,length:t,start:n,deferred:v},[e])}}catch(e){self.postMessage({error:String(e)})}};