/* shell login + header untuk halaman internal */
const Shell={
  me:null,
  async boot({roles,roleLabel,sub,onReady,idPrefix,asUser,onLogin,onLogout}){
    const asRole=roles&&roles.length?roles[0]:'admin';
    this.cfg={roles,roleLabel,sub,onReady,idPrefix,asUser,asRole,onLogin,onLogout};
    const q=asUser?'?u='+encodeURIComponent(asUser):'?r='+encodeURIComponent(asRole);
    try{this.me=await api('/api/me'+q)}catch(e){this.me=null}
    if(!this.me)return this.login();
    if(!(this.me.role==='admin'||roles.includes(this.me.role)))return this.denied();
    this.render();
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
    const tick=()=>{const n=Date.now();$('#clk').textContent='Live '+fTime(n)+' WIB'};tick();setInterval(tick,5000);
    this.cfg.onReady($('#main'),u);
  },
  stream(handlers,url='/api/stream'){
    return listen(url,handlers,ok=>{const l=$('#live');if(!l)return;l.classList.toggle('off',!ok);if(!ok)$('#clk').textContent='Terputus…';else{const n=Date.now();$('#clk').textContent='Live '+fTime(n)+' WIB';if(handlers._reconnect)handlers._reconnect()}});
  }
};
const debounce=(f,ms=250)=>{let t;return(...a)=>{clearTimeout(t);t=setTimeout(()=>f(...a),ms)}};
