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
let e,t,n,r,i,a,o;self.onmessage=async({data:s})=>{try{if(s.module){let a=s.memory??new WebAssembly.Memory({initial:2,maximum:2});e=new WebAssembly.Instance(s.module,{env:{memory:a}}).exports,s.memory?(i=a.buffer,t=new Int32Array(a.buffer,s.cursor,1)):(r=s.offset,new Float64Array(a.buffer,0,s.coefficients.length).set(s.coefficients),n=new Float64Array(a.buffer,r)),self.postMessage(null);return}if(s.prepare){try{let{createTransform:e}=await import(`./proj4fast.js`),{from:t,to:n,exact:r,enforceAxis:i}=s.prepare;a=e(t,n,{exact:r,enforceAxis:i}),o=a.engine===`utm`?s.prepare.utm:null,self.postMessage({prepared:!0})}catch{self.postMessage({prepared:!1})}return}let{end:c,chunk:l}=s,u=s.general&&o,{meridian:d,north:f}=u||s,p=u?s.inverse!==o.reversed:s.inverse,m=u?p?e.inverseChecked:e.forwardChecked:p?e.inverse:e.forward,h=s.general&&(s.inverse?a.inverseBatch:a.forwardBatch);if(t){for(;;){let e=Atomics.add(t,0,l)>>>0;if(e>=c)break;let n=Math.min(c,e+l);h?u&&m(e,e,n,d,f)||h(new Float64Array(i,e,(n-e)/8)):m(e,e,n,d,f)}self.postMessage(null)}else{let{buffer:e,length:t,start:i}=s,a=new Float64Array(e,0,t);if(h&&!u)h(a);else for(let e=0;e<t;e+=n.length){let t=a.subarray(e,e+n.length);n.set(t);let i=m(r,r,r+t.byteLength,d,f);u&&!i?h(t):a.set(t.length===n.length?n:n.subarray(0,t.length),e)}self.postMessage({buffer:e,length:t,start:i},[e])}}catch(e){self.postMessage({error:String(e)})}};