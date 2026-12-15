/* ikon (gaya lucide) */
const IC={
home:'<path d="m3 11 9-8 9 8"/><path d="M5 9.5V20h14V9.5"/><path d="M10 20v-6h4v6"/>', swap:'<path d="m17 3 4 4-4 4"/><path d="M3 7h18"/><path d="m7 21-4-4 4-4"/><path d="M21 17H3"/>',
cart:'<circle cx="8" cy="21" r="1"/><circle cx="19" cy="21" r="1"/><path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12"/>',
search:'<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
right:'<path d="m9 18 6-6-6-6"/>', left:'<path d="m15 18-6-6 6-6"/>',
plusc:'<circle cx="12" cy="12" r="10"/><path d="M8 12h8M12 8v8"/>', plus:'<path d="M5 12h14M12 5v14"/>', minus:'<path d="M5 12h14"/>',
timer:'<path d="M10 2h4"/><path d="M12 14l3-3"/><circle cx="12" cy="14" r="8"/>', clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
vert:'<path d="M12 3v18M8 7l4-4 4 4M8 17l4 4 4-4"/>', ruler:'<path d="M12 3v18M8 7l4-4 4 4M8 17l4 4 4-4"/>',
waves:'<path d="M2 6c.6.5 1.2 1 2.5 1C7 7 7 5 9.5 5c2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1M2 12c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1M2 18c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/>',
shield:'<path d="M20 13c0 5-3.5 7.5-7.7 8.9a1 1 0 0 1-.6 0C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.2-2.7a1.2 1.2 0 0 1 1.6 0C14.5 3.8 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/>',
checkc:'<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>', check:'<path d="M20 6 9 17l-5-5"/>',
cash:'<rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2"/><path d="M6 12h.01M18 12h.01"/>',
qr:'<rect width="5" height="5" x="3" y="3" rx="1"/><rect width="5" height="5" x="16" y="3" rx="1"/><rect width="5" height="5" x="3" y="16" rx="1"/><path d="M21 16h-3a2 2 0 0 0-2 2v3M21 21v.01M12 7v3a2 2 0 0 1-2 2H7M3 12h.01M12 3h.01M12 16v.01M16 12h1M21 12v.01M12 21v-1"/>',
card:'<rect width="20" height="14" x="2" y="5" rx="2"/><path d="M2 10h20"/>',
wallet:'<path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"/><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/>',
lock:'<rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
hourglass:'<path d="M5 22h14M5 2h14"/><path d="M17 22v-4.2a2 2 0 0 0-.6-1.4L12 12l-4.4 4.4a2 2 0 0 0-.6 1.4V22"/><path d="M7 2v4.2a2 2 0 0 0 .6 1.4L12 12l4.4-4.4A2 2 0 0 0 17 6.2V2"/>',
info:'<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>',
pin:'<path d="M20 10c0 4.99-5.54 10.19-7.4 11.8a1 1 0 0 1-1.2 0C9.54 20.19 4 14.99 4 10a8 8 0 0 1 16 0"/><circle cx="12" cy="10" r="3"/>',
dl:'<path d="M12 15V3M7 10l5 5 5-5"/><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>',
ticket:'<path d="M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2z"/><path d="M13 5v2M13 17v2M13 11v2"/>',
bag:'<path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/>',
cloud:'<path d="M12 2v2M4.9 4.9l1.4 1.4M20 12h2M17.7 6.3l1.4-1.4"/><path d="M15.9 12.2a4 4 0 0 0-7.4-1.3A4.5 4.5 0 0 0 9 20h8a4 4 0 0 0-1.1-7.8z" fill="#fff" stroke="#fff"/>',
out:'<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
cam:'<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3z"/><circle cx="12" cy="13" r="3"/>',
x:'<path d="M18 6 6 18M6 6l12 12"/>', xc:'<circle cx="12" cy="12" r="10"/><path d="m15 9-6 6M9 9l6 6"/>',
refresh:'<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8M21 3v5h-5M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16M8 16H3v5"/>',
copy:'<rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
link:'<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
trash:'<path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
user:'<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
flash:'<path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/>',
keyboard:'<rect x="2" y="4" width="20" height="16" rx="2"/><path d="M6 8h.01M10 8h.01M14 8h.01M18 8h.01M8 12h.01M12 12h.01M16 12h.01M7 16h10"/>',
star:'<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/>',
crown:'<path d="M3 7l4.5 3.5L12 4l4.5 6.5L21 7l-1.8 11H4.8z"/><path d="M4.8 18h14.4"/>',
sparkle:'<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M18.5 16.5l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7z"/>',
map:'<path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2z"/><path d="M9 4v14M15 6v14"/>',
nav:'<path d="M3 11l18-8-8 18-2-8z"/>',
ext:'<path d="M15 3h6v6M10 14 21 3"/><path d="M21 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5"/>',
meru:'<path d="M12 2 8.5 5h7zM12 6.5 7 10h10zM12 11.5 5.5 15h13zM12 16.5 4 20h16z"/><path d="M12 20v2"/>',
chart:'<path d="M3 3v18h18"/><path d="M7 15v3M12 10v8M17 6v12"/>',
gate:'<path d="M4 21V8l8-5 8 5v13"/><path d="M9 21v-7h6v7"/><path d="M2 21h20"/>',
leaf:'<path d="M11 20A7 7 0 0 1 4 13c0-6 7-10 16-10 0 9-4 16-9 17z"/><path d="M4 21c2-6 6-9 10-11"/>',
globe:'<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.4 3 14.6 0 18M12 3c-3 3.4-3 14.6 0 18"/>',
bank:'<path d="M3 21h18"/><path d="M6 21v-8M10 21v-8M14 21v-8M18 21v-8"/><path d="M12 3 20 8H4z"/>',
store:'<path d="M3 6l1.4-3h15.2L21 6"/><path d="M4.5 6v13a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1V6"/><path d="M3 6h18"/><path d="M9.5 20v-6h5v6"/>',
chevd:'<path d="m6 9 6 6 6-6"/>',
chat:'<path d="M21 14.5a2.5 2.5 0 0 1-2.5 2.5H8l-4 4V5.5A2.5 2.5 0 0 1 6.5 3h12A2.5 2.5 0 0 1 21 5.5z"/>'
};
const ico=(n,s=18,sw=2)=>`<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">${IC[n]||''}</svg>`;
const rp=n=>'Rp '+Math.round(n).toLocaleString('id-ID');
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const $=(s,r=document)=>r.querySelector(s), $$=(s,r=document)=>[...r.querySelectorAll(s)];
const BL=['Jan','Feb','Mar','Apr','Mei','Jun','Jul','Agu','Sep','Okt','Nov','Des'];
const BF=['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];
const HR=['Min','Sen','Sel','Rab','Kam','Jum','Sab'];
const HF=['Minggu','Senin','Selasa','Rabu','Kamis','Jumat','Sabtu'];
const W=t=>new Date(+t+7*3600e3); // WIB via getUTC*
const fDate=(t,full)=>{const d=W(t),M=full?BF:BL;return d.getUTCDate()+' '+M[d.getUTCMonth()]+' '+d.getUTCFullYear()};
const fTime=t=>{const d=W(t);return String(d.getUTCHours()).padStart(2,'0')+'.'+String(d.getUTCMinutes()).padStart(2,'0')};
const fTimeS=t=>fTime(t)+'.'+String(W(t).getUTCSeconds()).padStart(2,'0');
async function api(url,opt={}){
  const o={method:opt.method||'GET',headers:{...(opt.headers||{})},cache:'no-store'};
  if(opt.body!==undefined){o.body=JSON.stringify(opt.body);o.headers['Content-Type']='application/json'}
  const tries=o.method==='GET'?(opt.tries||2):1;
  let r,last;
  for(let i=0;i<tries;i++){
    try{r=await fetch(url,o);break}catch(e){last=e;if(i+1<tries)await new Promise(t=>setTimeout(t,400*(i+1)))}
  }
  if(!r){const e=new Error('Tidak dapat terhubung ke server.');e.net=true;throw e}
  const j=await r.json().catch(()=>({}));
  if(!r.ok){const e=new Error(j.error||'Terjadi kesalahan');e.status=r.status;e.body=j;throw e}
  return j;
}
const TOAST_MS=2400;
function toastEl(){
  let t=$('.toast');
  if(!t){
    t=document.createElement('div');t.className='toast';
    t.innerHTML='<span class="toast-ic"></span><span class="toast-tx"></span><span class="toast-bar"></span>';
    t.addEventListener('click',()=>{clearTimeout(t._t);t._t=null;t.classList.remove('show','run','paused')});
    t.addEventListener('mouseenter',()=>{
      if(!t._t)return;clearTimeout(t._t);t._t=null;
      t._left=Math.max(700,t._left-(performance.now()-t._start));
      t.classList.add('paused');
    });
    t.addEventListener('mouseleave',()=>{
      if(t._t)return;t.classList.remove('paused');t._start=performance.now();
      t._t=setTimeout(()=>{t.classList.remove('show','run');t._t=null},t._left);
    });
    document.body.appendChild(t);
  }
  return t;
}
function toast(msg,bad){
  const t=toastEl();
  t.querySelector('.toast-tx').textContent=msg;
  t.querySelector('.toast-ic').innerHTML=ico(bad==='info'?'info':(bad?'x':'check'),11,3.2);
  t.classList.toggle('bad',bad===true);
  t.classList.toggle('info',bad==='info');
  t.classList.remove('paused');
  if(!t.classList.contains('show'))requestAnimationFrame(()=>t.classList.add('show'));
  t.classList.remove('run');void t.offsetWidth;t.classList.add('run');
  t._left=TOAST_MS;t._start=performance.now();
  clearTimeout(t._t);t._t=setTimeout(()=>{t.classList.remove('show','run');t._t=null},TOAST_MS);
}
function qrSvg(text,px,margin=0){
  const q=qrcode(0,'M');q.addData(text);q.make();const n=q.getModuleCount();let d='';
  for(let r=0;r<n;r++)for(let c=0;c<n;c++)if(q.isDark(r,c))d+=`M${c+margin} ${r+margin}h1v1h-1z`;
  const s=n+margin*2;return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${s} ${s}" width="${px}" height="${px}" shape-rendering="crispEdges"><path d="${d}" fill="#181C19"/></svg>`;
}
function qrCanvas(ctx,text,x,y,size){
  const q=qrcode(0,'M');q.addData(text);q.make();const n=q.getModuleCount(),m=size/n;ctx.fillStyle='#181C19';
  for(let r=0;r<n;r++)for(let c=0;c<n;c++)if(q.isDark(r,c))ctx.fillRect(Math.round(x+c*m),Math.round(y+r*m),Math.ceil(m),Math.ceil(m));
}
/* SSE tahan mati: sambung ulang bertahap + cadangan tarik data berkala */
function listen(url,handlers,onState,opt={}){
  let es,dead=false,wait=null,poll=null,live=false,fails=0;
  const say=v=>{if(v!==live){live=v;onState&&onState(v)}};
  const stop=()=>{clearTimeout(wait);wait=null;if(es){try{es.close()}catch(e){}es=null}};
  const beat=()=>{fails=0;if(poll){clearInterval(poll);poll=null}opt.data&&opt.data();say(true)};
  const open=()=>{
    if(dead)return;stop();
    try{es=new EventSource(url)}catch(e){return fail()}
    es.onopen=beat;
    es.onerror=()=>fail();
    for(const k in handlers)es.addEventListener(k,e=>{beat();try{handlers[k](JSON.parse(e.data))}catch(x){}});
  };
  const fail=()=>{
    stop();say(false);fails++;
    const back=Math.min(15000,1000*2**Math.min(fails,4));
    wait=setTimeout(open,back);
    if(opt.poll&&!poll)poll=setInterval(()=>{if(!dead)try{opt.poll()}catch(e){}},opt.every||4000);
  };
  open();
  return{close(){dead=true;stop();clearInterval(poll);poll=null},get live(){return live}};
}
/* kamera scanner (BarcodeDetector -> fallback jsQR) */
class Scanner{
  constructor(video,onCode){this.v=video;this.on=onCode;this.run=false;this.cv=document.createElement('canvas');this.cx=this.cv.getContext('2d',{willReadFrequently:true});this.last='';this.lastAt=0;this.hold=0}
  async start(){
    this.stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:1280},height:{ideal:720}},audio:false});
    this.v.srcObject=this.stream;this.v.setAttribute('playsinline','');await this.v.play();
    if('BarcodeDetector' in window){try{this.bd=new BarcodeDetector({formats:['qr_code']})}catch(e){this.bd=null}}
    this.run=true;this.loop();
  }
  stop(){this.run=false;if(this.stream)this.stream.getTracks().forEach(t=>t.stop());this.stream=null}
  pause(ms){this.hold=Date.now()+ms}
  async loop(){
    if(!this.run)return;
    if(Date.now()>=this.hold&&this.v.readyState>=2){
      let val=null;
      try{
        if(this.bd){const r=await this.bd.detect(this.v);if(r[0])val=r[0].rawValue}
        else if(window.jsQR){const w=this.v.videoWidth,h=this.v.videoHeight,k=Math.min(1,640/w);this.cv.width=w*k;this.cv.height=h*k;this.cx.drawImage(this.v,0,0,this.cv.width,this.cv.height);
          const id=this.cx.getImageData(0,0,this.cv.width,this.cv.height);const r=jsQR(id.data,id.width,id.height,{inversionAttempts:'dontInvert'});if(r)val=r.data}
      }catch(e){}
      if(val&&(val!==this.last||Date.now()-this.lastAt>3000)){this.last=val;this.lastAt=Date.now();this.on(val)}
    }
    setTimeout(()=>requestAnimationFrame(()=>this.loop()),this.bd?60:90);
  }
}
