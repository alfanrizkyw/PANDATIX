/* shell login + header untuk halaman internal */
const Shell={
  me:null,conn:false,downAt:0,lastAt:0,
  async boot({roles,roleLabel,sub,onReady,idPrefix,asUser,onLogin,onLogout,every}){
    const asRole=roles&&roles.length?roles[0]:'admin';
    this.cfg={roles,roleLabel,sub,onReady,idPrefix,asUser,asRole,onLogin,onLogout,every};
    const q=asUser?'?u='+encodeURIComponent(asUser):'?r='+encodeURIComponent(asRole);
    /* jaringan bermasalah bukan berarti keluar: coba beberapa kali sebelum melempar ke login */
    let me,down=false;
    for(let i=0;i<4;i++){
      try{me=await api('/api/me'+q,{tries:2});down=false;break}
      catch(e){down=true;if(e.status===401||e.status===403){me=null;down=false;break}if(i<3)await new Promise(t=>setTimeout(t,700*(i+1)))}
    }
    if(down&&!this.me)return this.offline(q);
    /* sekali lagi sebelum melempar ke login: satu jawaban kosong tidak boleh langsung mengeluarkan Anda */
    if(!me){await new Promise(t=>setTimeout(t,700));try{me=await api('/api/me'+q,{tries:2})}catch(e){if(!(e.status===401||e.status===403))return this.offline(q)}}
    if(!me)return this.login();
    this.me=me;
    if(!(this.me.role==='admin'||roles.includes(this.me.role)))return this.denied();
    this.render();
  },
  offline(q){
    document.body.innerHTML=`<div class="login"><div class="card"><div class="logo">PANDATIX</div><h3>Menyambungkan…</h3><p>Server sedang sibuk atau jaringan terputus. Data Anda aman, tidak perlu login ulang.</p><button class="btn block" onclick="Shell.retry('${esc(q)}')">Coba Lagi</button></div></div>`;
  },
  async retry(q){
    const b=document.querySelector('.btn');if(b){b.disabled=true;b.textContent='Menyambungkan…'}
    try{this.me=await api('/api/me'+q,{tries:3})}catch(e){this.offline(q);return}
    if(!this.me)return this.login();
    document.body.innerHTML='';this.render();
  },
  /* dipanggil halaman saat sebuah permintaan dijawab 401: pastikan sesinya memang habis sebelum keluar */
  async recheck(){
    if(this._rc)return;this._rc=true;
    const c=this.cfg||{},q=c.asUser?'?u='+encodeURIComponent(c.asUser):'?r='+encodeURIComponent(c.asRole||'admin');
    try{
      for(let i=0;i<2;i++){
        let me;
        try{me=await api('/api/me'+q,{tries:2})}catch(e){if(!(e.status===401||e.status===403))return;me=null}
        if(me){this.me=me;return}
        await new Promise(t=>setTimeout(t,800));
      }
      this.login();
    }finally{this._rc=false}
  },
  login(){
    const p=new URLSearchParams();
    p.set('role',this.cfg.asRole||'admin');
    if(this.cfg.asUser)p.set('u',this.cfg.asUser);
    const next=location.pathname+location.search;
    if(next&&next!=='/login'&&next!=='/staff')p.set('next',next);
    location.replace('/login?'+p.toString());
  },
  denied(){
    const r=encodeURIComponent(this.cfg.asRole||'admin');
    document.body.innerHTML=`<div class="login"><div class="card"><div class="logo">PANDATIX</div><h3>Akses ditolak</h3><p>Akun <b>${esc(this.me.username)}</b> tidak punya akses ke halaman ${this.cfg.roleLabel}.</p><div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn block" onclick="Shell.logout()">Keluar &amp; Ganti Akun</button><a class="btn btn-out block" href="/login?role=${r}">Ke Halaman Login</a></div></div></div>`;
  },
  async logout(){
    const q=this.cfg.asUser?'?u='+encodeURIComponent(this.cfg.asUser):'?r='+encodeURIComponent(this.cfg.asRole||'admin');
    try{await api('/api/logout'+q,{method:'POST',body:{}})}catch(e){}
    if(this.cfg.onLogout)this.cfg.onLogout();else location.href='/login?role='+encodeURIComponent(this.cfg.asRole||'admin');
  },
  render(){
    const {roleLabel,sub,idPrefix}=this.cfg,u=this.me,ini=u.name.split(/\s+/).map(x=>x[0]).slice(0,2).join('').toUpperCase();
    const root=document.createElement('div');
    root.innerHTML=`<header class="sh"><div class="wrap"><div class="sh-l"><div class="row"><span class="logo">PANDATIX</span><span class="role">${roleLabel}</span></div><small>Lembah Pandawa, Pandaan</small></div>
    <div class="sh-r"><span class="live" id="live"><i></i><span id="clk">Live</span></span><span class="sh-sep"></span><div class="usr"><div><b>${esc(u.name)}</b><small>ID #${(idPrefix||u.role.toUpperCase())}-${esc(u.username.toUpperCase().replace(/[^A-Z0-9]/g,'').slice(-2)||'01')}</small></div><span class="av">${ini}</span></div>
    <button class="out" onclick="Shell.logout()">${ico('out',16,2)}Keluar</button></div></div></header><main class="main" id="main"></main>`;
    document.body.innerHTML='';document.body.appendChild(root);
    this.lastAt=Date.now();this.paint();setInterval(()=>this.paint(),2000);
    this.cfg.onReady($('#main'),u);
  },
  stamp(){this.lastAt=Date.now()},
  paint(){
    const c=$('#clk'),l=$('#live');if(!c)return;
    if(this.conn)this.downAt=0;
    const bad=this.downAt>0&&Date.now()-this.downAt>6000;
    l&&l.classList.toggle('off',bad&&!this.conn);
    if(!bad){c.textContent='Live '+fTime(Date.now())+' WIB';return}
    const st=this.lastAt&&Date.now()-this.lastAt<70e3;
    c.textContent=(st?'Tarik otomatis ':'Terputus ')+fTime(this.lastAt||Date.now())+' WIB';
  },
  stream(handlers,url='/api/stream'){
    const c=this.cfg||{};
    const k=c.asUser?'u='+encodeURIComponent(c.asUser):'r='+encodeURIComponent(c.asRole||'admin');
    const full=/[?&](u|r)=/.test(url)?url:url+(url.includes('?')?'&':'?')+k;
    const resync=()=>{try{handlers._reconnect&&handlers._reconnect()}catch(e){}};
    /* server mengirim 'ping' tiap 15 detik sebagai tanda hidup (indikator Live). Penarikan berkala tetap jalan karena event dari
       instance lain tidak sampai ke sini, tapi halaman hanya digambar ulang kalau datanya benar-benar berubah. */
    handlers=Object.assign({ping:()=>{}},handlers);
    /* serverless bisa memutus SSE dan event dari instance lain tidak sampai ke sini: tarik data berkala */
    const t=setInterval(()=>{if(document.hidden)return;resync()},c.every||6000);
    const h=listen(full,handlers,ok=>{this.conn=ok;if(ok)this.downAt=0;else{this.downAt=this.downAt||Date.now();this.paint()}},{data:()=>this.stamp(),poll:resync,every:c.every||6000});
    return{close(){clearInterval(t);h.close()}};
  }
};
const debounce=(f,ms=250)=>{let t;return(...a)=>{clearTimeout(t);t=setTimeout(()=>f(...a),ms)}};
