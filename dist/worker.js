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
var i,b,t,u,M,p,w;self.onmessage=async({data:r})=>{try{if(r.module){let e=r.memory??new WebAssembly.Memory({initial:2,maximum:2});i=new WebAssembly.Instance(r.module,{env:{memory:e}}).exports,r.memory?(M=e.buffer,b=new Int32Array(e.buffer,r.cursor,1)):(u=r.offset,new Float64Array(e.buffer,0,r.coefficients.length).set(r.coefficients),t=new Float64Array(e.buffer,u)),self.postMessage(null);return}if(r.prepare){try{let{createTransform:e}=await import("./proj4fast.js"),{from:s,to:y,exact:l,enforceAxis:n}=r.prepare;p=e(s,y,{exact:l,enforceAxis:n}),w=p.engine==="utm"?r.prepare.utm:null,self.postMessage({prepared:!0})}catch{self.postMessage({prepared:!1})}return}let{end:m,chunk:v}=r,o=r.general&&w,{meridian:g,north:a}=o||r,A=o?r.inverse!==w.reversed:r.inverse,h=o?A?i.inverseChecked:i.forwardChecked:A?i.inverse:i.forward,f=r.general&&(r.inverse?p.inverseBatch:p.forwardBatch);if(b){for(;;){let e=Atomics.add(b,0,v)>>>0;if(e>=m)break;let s=Math.min(m,e+v);f?(!o||!h(e,e,s,g,a))&&f(new Float64Array(M,e,(s-e)/8)):h(e,e,s,g,a)}self.postMessage(null)}else{let{buffer:e,length:s,start:y}=r,l=new Float64Array(e,0,s);if(f&&!o)f(l);else for(let n=0;n<s;n+=t.length){let c=l.subarray(n,n+t.length);t.set(c);let k=h(u,u,u+c.byteLength,g,a);if(o&&!k){f(c);continue}l.set(c.length===t.length?t:t.subarray(0,c.length),n)}self.postMessage({buffer:e,length:s,start:y},[e])}}catch(m){self.postMessage({error:String(m)})}};
