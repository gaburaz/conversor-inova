/* Setor fiscal (só o consultor): parcelamentos, fechamento fiscal e obrigações acessórias.
   Cada controle é uma planilha do Excel/SharePoint. Ela é lida aqui no navegador (todas as abas visíveis),
   vira uma tabela com busca, filtros e destaque de situação, e o servidor guarda as versões enviadas. */
const FIS_TIPOS = {
  parcelamento: { nome:'Parcelamentos', ic:'coin', cor:'#902884', desc:'Parcelamentos em andamento, parcelas pagas e em aberto.' },
  fechamento:   { nome:'Fechamento fiscal', ic:'check', cor:'#566BAF', desc:'Andamento do fechamento fiscal de cada empresa no mês.' },
  obrigacoes:   { nome:'Obrigações acessórias', ic:'doc', cor:'#0F7C86', desc:'Declarações e obrigações acessórias: o que foi entregue e o que falta.' },
};
const fs = { tipo:'', resumos:null, dados:{}, verId:{}, aba:{}, q:'', emp:'', resp:'', sv:'', cls:'', ocupado:false };
const fisLimparFiltros = () => { fs.q=''; fs.emp=''; fs.resp=''; fs.sv=''; fs.cls=''; };
const fisTemFiltro = () => !!(fs.q||fs.emp||fs.resp||fs.sv||fs.cls);
const FIS_LIM_RENDER = 1500;

/* ---------- situação de uma célula: ok / pendente / atrasado (ocorrência) / não se aplica ---------- */
function fisClasse(v){
  if(!v || v.length > 40) return '';
  const t = norm(v).trim();
  if(!t) return '';
  if(/\b(atrasad|vencid|rescindid|indeferid|irregular|erro|ocorrencia|nao entregue|nao pago|nao paga|nao enviad|nao transmitid|em atraso)/.test(t)) return 'atr';
  if(/\b(pendent|em aberto|aberto|aberta|aguardando|aguarda|falta|andamento|a fazer|a entregar|a pagar|a enviar|a apurar|em analise|parcial|nao iniciad|a vencer)/.test(t)) return 'pend';
  if(/^(ok|sim|x|✓|✔|☑|feito|feita|pago|paga|pagos|pagas)$/.test(t)) return 'ok';
  if(/^(pago |paga |quitad|entregue|transmitid|enviad|conclu|finalizad|em dia|regular$|deferid|sem movimento|s\/ ?movimento|apurad|fechad|declarad|retificad|consolidad|liquidad)/.test(t)) return 'ok';
  if(/^(dispensad|desobrigad|n\/a$|na$|nao se aplica|isent|baixad|cancelad)/.test(t)) return 'na';
  return '';
}
const fisNum = s => { if(s==null || s==='') return NaN; const t = String(s).replace(/R\$|\s|%/g,''); if(!/^-?[\d.]*,?\d+$/.test(t) && !/^-?\d+(\.\d+)?$/.test(t)) return NaN; return /,/.test(t) ? +t.replace(/\./g,'').replace(',','.') : +t; };
const fisData = s => { const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(s||'').trim()); return m ? m[3]+'-'+m[2]+'-'+m[1] : null; };
const fisCnpj = n => { const d = String(n).padStart(14,'0'); return d.slice(0,2)+'.'+d.slice(2,5)+'.'+d.slice(5,8)+'/'+d.slice(8,12)+'-'+d.slice(12); };

/* Regras de cada controle (do jeito que as planilhas da Inova são preenchidas).
   colunas(nh): índices das colunas de situação; classe(v, linha): ok / pend / atr / na; vazio(linha): texto da célula em branco */
const temDebitoAuto = l => /debito automatic/.test(norm(l.join(' ')));
const FIS_PERFIL = {
  parcelamento: {
    rot: { ok:'Enviados', pend:'A enviar', atr:'Ocorrências', na:'Débito automático' },
    colunas: nh => nh.map((h,i)=>/^(status|situacao)$/.test(h.trim()) ? i : -1).filter(i=>i>=0).slice(0,1),
    classe(v, l){ const t = norm(v).trim();
      if(!t) return temDebitoAuto(l) ? 'na' : 'pend';
      if(/ocorr|erro|atras|vencid|problema|rescindid/.test(t)) return 'atr';
      if(/enviad|pago|quitad|liquidad|entregue/.test(t)) return 'ok';
      if(/encerrad|cancelad|nao e nossa|baixad/.test(t)) return 'na';
      return 'pend'; },
    vazio: l => temDebitoAuto(l) ? 'Débito automático' : 'A enviar',
  },
  fechamento: {
    rot: { ok:'Enviados / sem movimento', pend:'Em andamento', atr:'Ocorrências', na:'Suspensas e outras' },
    colunas: nh => nh.map((h,i)=>/^(status|situacao)$/.test(h.trim()) ? i : -1).filter(i=>i>=0).slice(0,1),
    classe(v){ const t = norm(v).trim();
      if(!t) return 'pend';
      if(/ocorr|erro|atras/.test(t)) return 'atr';
      if(/enviad|sem movimento|entregue|conclu/.test(t)) return 'ok';
      if(/suspens|proxima|nao e nossa|baixad|inativ|encerrad/.test(t)) return 'na';
      return 'pend'; }, // a apurar, apurado, conferido, verificar a empresa…
    vazio: () => 'A apurar',
  },
  obrigacoes: {
    rot: { ok:'Entregues', pend:'Faltam entregar', atr:'Com problema', na:'Não se aplica' },
    // as declarações ficam entre a coluna de tributação e a de observações
    colunas(nh){ const ini = nh.findIndex(h=>/^(tributacao|regime)/.test(h)); if(ini<0) return [];
      let fim = nh.findIndex((h,i)=>i>ini && /^observ/.test(h)); if(fim<0) fim = nh.length;
      return Array.from({length:fim-ini-1}, (_,k)=>ini+1+k); },
    classe(v){ const t = norm(v).trim();
      if(!t) return 'pend';
      if(fisData(v)) return 'ok';
      if(/dispens|desobrig|sem i\.? ?e|i\.? ?e\.? baixad|baixad|matriz|simples|^n\/?a$|nao se aplica|isent|inativ|sem movimento/.test(t)) return 'na';
      if(/entregue|transmitid|enviad|^ok$/.test(t)) return 'ok';
      if(/erro|rejeit|ocorr|atras|multa/.test(t)) return 'atr';
      return 'pend'; },
    vazio: () => 'Falta',
  },
};
const FIS_ROT_PADRAO = { ok:'Em dia / concluídos', pend:'Pendentes', atr:'Atrasados / ocorrências', na:'Não se aplica' };

/* ---------- mês de cada aba ("112026", "09.2025", "NOVEMBRO 2026") ---------- */
const FIS_MESES = ['janeiro','fevereiro','marco','abril','maio','junho','julho','agosto','setembro','outubro','novembro','dezembro'];
function fisMesDaAba(nome){
  const t = norm(nome).trim();
  const i = FIS_MESES.findIndex(m=>t.includes(m)), y = /(20\d{2})/.exec(t);
  if(i>=0 && y) return y[1]+'-'+String(i+1).padStart(2,'0');
  const m = /(?:^|\D)(\d{1,2})[.\-\/ ]?(20\d{2})(?:\D|$)/.exec(t);
  if(m && +m[1]>=1 && +m[1]<=12) return m[2]+'-'+String(+m[1]).padStart(2,'0');
  return null;
}
// aba que abre primeiro: a do mês mais recente até hoje (as de meses futuros ficam para depois)
function fisAbaPadrao(abas){
  const hoje = hojeISO().slice(0,7); let best = -1, bm = '';
  abas.forEach((a,i)=>{ const m = fisMesDaAba(a.nome); if(m && m<=hoje && m>=bm){ bm=m; best=i; } });
  return best>=0 ? best : abas.length-1;
}

/* ---------- leitura da planilha (no navegador) ---------- */
function fisCelula(c){
  if(!c || c.v==null) return '';
  if(c.t==='s' || c.t==='str') return String(c.v).replace(/\s+/g,' ').trim();
  if(c.t==='b') return c.v ? 'Sim' : 'Não';
  if(c.t==='e') return '';
  if(c.t==='d' && c.v instanceof Date){ const d=c.v; return String(d.getDate()).padStart(2,'0')+'/'+String(d.getMonth()+1).padStart(2,'0')+'/'+d.getFullYear(); }
  if(c.t==='n'){
    const v = c.v, z = String(c.z||'');
    if(z && z!=='General' && XLSX.SSF.is_date(z)){
      const p = XLSX.SSF.parse_date_code(v);
      if(p && p.y > 1900) return String(p.d).padStart(2,'0')+'/'+String(p.m).padStart(2,'0')+'/'+p.y;
      return c.w ? String(c.w) : '';
    }
    if(Number.isInteger(v) && v>=1e11 && v<1e14) return fisCnpj(v); // CNPJ guardado como número
    if(/"/.test(z) && !/R\$/.test(z)){ try{ return XLSX.SSF.format(z, v); }catch(e){} } // formatos como 00"/"00"/"0000
    if(/%/.test(z)) return (v*100).toLocaleString('pt-BR',{maximumFractionDigits:2})+'%';
    if(/R\$|0[.,]00|#,##0/.test(z)){ const dec = /0[.,]0/.test(z) ? 2 : 0; return (/R\$/.test(z)?'R$ ':'')+v.toLocaleString('pt-BR',{minimumFractionDigits:dec,maximumFractionDigits:dec}); }
    return Number.isInteger(v) ? String(v) : v.toLocaleString('pt-BR',{maximumFractionDigits:2});
  }
  return c.w ? String(c.w).trim() : String(c.v).trim();
}
function fisLerAba(ws, nome){
  if(!ws || !ws['!ref']) return null;
  const rg = XLSX.utils.decode_range(ws['!ref']);
  const R1 = Math.min(rg.e.r, rg.s.r + 7999), C1 = Math.min(rg.e.c, rg.s.c + 119);
  const g = [];
  for(let R=rg.s.r; R<=R1; R++){ const lin=[]; for(let C=rg.s.c; C<=C1; C++) lin.push(fisCelula(ws[XLSX.utils.encode_cell({r:R,c:C})])); g.push(lin); }
  // células mescladas: o valor vale para a área toda (nome da empresa em várias linhas, mês em várias colunas)
  for(const m of ws['!merges']||[]){
    const r0=m.s.r-rg.s.r, c0=m.s.c-rg.s.c; if(r0<0||c0<0||r0>=g.length) continue;
    const v=g[r0][c0]; if(!v) continue;
    for(let r=r0; r<=Math.min(m.e.r-rg.s.r, g.length-1); r++) for(let c=c0; c<=Math.min(m.e.c-rg.s.c, g[0].length-1); c++) if(!g[r][c]) g[r][c]=v;
  }
  // linha de cabeçalho: pontua textos curtos que não são números, datas nem situações; nomes típicos de coluna valem mais
  const ehTexto = v => v && v.length<=60 && isNaN(fisNum(v)) && !fisData(v) && !fisClasse(v);
  const CAB_TIPICO = /^(empresa|cliente|cnpj|cpf|razao|nome|status|situacao|valor|data|venc|prazo|competencia|mes|obs|respons|regime|tributacao|orgao|modalidade|parcela|n[ºo°]|numero|codigo|tipo|declaracao|obrigacao|periodo|municipio|sistema)/;
  let hr=-1, best=1;
  for(let r=0; r<Math.min(25, g.length); r++){
    const txt=[...new Set(g[r].filter(ehTexto))], n = txt.length + txt.filter(v=>CAB_TIPICO.test(norm(v))).length;
    if(n>best){ best=n; hr=r; }
  }
  let cab = hr>=0 ? g[hr].slice() : g[0].map((_,i)=>XLSX.utils.encode_col(rg.s.c+i)), dois = false;
  // cabeçalho em duas linhas (ex.: mês na de cima, item na de baixo)
  if(hr>0){
    const cima = g[hr-1], dist = new Set(cima.filter(Boolean));
    if(dist.size>=2 && cima.filter(Boolean).length < g[hr].filter(Boolean).length && (dois = true)) cab = cab.map((v,i)=> cima[i] && cima[i]!==v ? (v ? cima[i]+' · '+v : cima[i]) : v);
  }
  const titulo = g.slice(0, Math.max(0, hr - (dois ? 1 : 0))).map(l=>[...new Set(l.filter(Boolean))].join(' · ')).filter(Boolean).slice(0,3);
  // a tabela termina na primeira sequência de 3 linhas vazias (abaixo costuma haver listas auxiliares)
  let linhas = [], vazias = 0;
  for(const l of g.slice(hr+1)){
    if(!l.some(Boolean)){ if(++vazias>=3 && linhas.length) break; continue; }
    vazias = 0; linhas.push(l);
  }
  // e na primeira sequência de 2 colunas vazias (à direita costuma haver listas de opções)
  const temDado = i => !!cab[i] || linhas.some(l=>l[i]);
  let fimC = cab.length, vc = 0, comecou = false;
  for(let i=0; i<cab.length; i++){ if(temDado(i)){ comecou = true; vc = 0; } else if(comecou && ++vc>=2){ fimC = i-1; break; } }
  const usa = cab.map((_,i)=> i<fimC && temDado(i));
  cab = cab.map((h,i)=>{ if(h) return h; const vs=linhas.map(l=>l[i]).filter(Boolean); return vs.length && vs.every(v=>/^\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}$/.test(v)) ? 'CNPJ' : ''; });
  // coluna sem título logo depois de uma com título (ex.: várias colunas de Observações): "Observações 2"
  let ant = '', seq = 1;
  cab = cab.map((h,i)=>{ if(!usa[i]) return h; if(h){ ant = h; seq = 1; return h; } return ant ? ant+' '+(++seq) : ''; });
  cab = cab.filter((_,i)=>usa[i]).map((h,i)=>h || 'Coluna '+(i+1));
  linhas = linhas.map(l=>l.filter((_,i)=>usa[i])).filter(l=>l.join('|')!==cab.join('|'));
  if(!linhas.length || !cab.length) return null;
  return { nome: nome.trim(), titulo, cab, linhas: linhas.slice(0, 6000) };
}
function fisLerPlanilha(wb){
  const info = (wb.Workbook && wb.Workbook.Sheets) || [];
  const abas = [];
  wb.SheetNames.forEach((n,i)=>{
    if(info[i] && info[i].Hidden) return;      // abas ocultas ficam de fora
    if(/^resumo/i.test(n.trim())) return;      // tabelas dinâmicas de resumo: o painel faz o próprio resumo
    const a = fisLerAba(wb.Sheets[n], n); if(a) abas.push(a); });
  if(!abas.length) throw new Error('Não encontrei nenhuma aba com dados nessa planilha.');
  return { abas: abas.slice(-40) };
}

/* ---------- análise de uma aba ---------- */
const fisAnalises = new WeakMap();
function fisAnalisar(a, tipo){
  if(fisAnalises.has(a)) return fisAnalises.get(a);
  const n = a.cab.length, nh = a.cab.map(h=>norm(h).trim());
  let P = FIS_PERFIL[tipo], status = P ? P.colunas(nh) : [];
  if(!status.length) P = null; // planilha num formato diferente: usa as regras gerais
  const money = [];
  let emp = nh.findIndex(h=>/^(empresa|cliente|razao|contribuinte|nome|fantasia)/.test(h));
  const resp = nh.findIndex(h=>/^respons/.test(h));
  for(let i=0; i<n; i++){
    const vals = a.linhas.map(l=>l[i]).filter(Boolean);
    if(!P){ const comCls = vals.filter(v=>fisClasse(v)).length;
      if((/status|situa|entreg|pago|andamento|feito|conclu|transmi|enviad/.test(nh[i]) && comCls) || (vals.length>=2 && comCls/vals.length>=.5)) status.push(i); }
    if(/valor|saldo|total|montante|divida|principal|multa|juros/.test(nh[i]) && !/qtd|quant|n[ºo°]|numero|data/.test(nh[i])){
      const nums = vals.map(fisNum).filter(x=>!isNaN(x));
      if(nums.length && nums.length>=vals.length*.6 && vals.some(v=>/,\d{2}$|R\$/.test(v))) money.push(i);
    }
  }
  if(emp<0){ for(let i=0; i<n && emp<0; i++){ const vs=a.linhas.map(l=>l[i]).filter(v=>v && isNaN(fisNum(v)) && !fisData(v) && !fisClasse(v)); if(vs.length>=a.linhas.length*.5 && new Set(vs).size>1) emp=i; } }
  status = status.filter(i=>i!==emp);
  const classe = P ? (v,l)=>P.classe(v||'', l) : v=>fisClasse(v);
  const rank = { '':0, na:1, ok:2, pend:3, atr:4 };
  const matriz = status.length >= 3, cont = { ok:0, pend:0, atr:0, na:0 }, tem = [], cel = [], valida = [];
  const cls = a.linhas.map(l=>{
    const ok = emp<0 || !!l[emp]; valida.push(ok);
    const cs = ok ? status.map(i=>classe(l[i], l)) : status.map(()=>''); cel.push(cs);
    const t = new Set(cs.filter(Boolean)); tem.push(t);
    let c = ''; for(const k of cs) if(rank[k]>rank[c]) c=k;
    if(matriz) cs.forEach(k=>{ if(k) cont[k]++; }); else if(c) cont[c]++;
    return c;
  });
  // valores de situação que aparecem (para o filtro "Status")
  const valores = new Map();
  if(status.length===1) a.linhas.forEach((l,r)=>{ if(!valida[r]) return; const v = l[status[0]] || '(em branco)'; valores.set(v, (valores.get(v)||0)+1); });
  const r = { status, emp, resp, money: money.slice(0,3), cls, cel, tem, cont, matriz, valida, valores, P,
              rot: P ? P.rot : FIS_ROT_PADRAO, vazio: P ? P.vazio : ()=>'' };
  fisAnalises.set(a, r);
  return r;
}
function fisResumo(dados, tipo){
  const i = fisAbaPadrao(dados.abas), a = dados.abas[i], x = fisAnalisar(a, tipo);
  return { abas: dados.abas.length, aba: a.nome, linhas: x.valida.filter(Boolean).length, ok:x.cont.ok, pend:x.cont.pend, atr:x.cont.atr, na:x.cont.na };
}

/* ---------- navegação ---------- */
async function abrirFiscal(tipo){
  if(tipo && !FIS_TIPOS[tipo]) tipo='';
  fs.tipo = tipo; fisLimparFiltros();
  [...$('fisTabs').children].forEach(b=>b.classList.toggle('on', b.dataset.t===tipo));
  document.querySelectorAll('#sbFis [data-fis]').forEach(a=>a.classList.toggle('on', a.dataset.fis===tipo));
  $('fisTit').textContent = tipo ? FIS_TIPOS[tipo].nome : 'Fiscal';
  $('fisSub').textContent = tipo ? FIS_TIPOS[tipo].desc : 'Parcelamentos, fechamento fiscal e obrigações acessórias em um lugar só.';
  document.title = (tipo ? FIS_TIPOS[tipo].nome : 'Fiscal')+' · Painel do consultor';
  $('fisHome').hidden = !!tipo; $('fisTipo').hidden = !tipo;
  fisAbasLateral();
  if(!tipo){ $('fisHome').innerHTML = fs.resumos ? '' : '<div class="nodata">Carregando…</div>'; if(fs.resumos) fisDesenharHome(); await fisCarregarResumos(); return fisDesenharHome(); }
  fisCarregarResumos();
  if(!fs.dados[tipo]){ $('fisHist').innerHTML='<li class="none">Carregando…</li>'; $('fisView').innerHTML='<div class="nodata">Carregando planilha…</div>'; }
  else fisDesenharTipo();
  await fisCarregarTipo(tipo);
}
async function fisCarregarResumos(){
  try{ fs.resumos = await api('fiscal'); }catch(e){ return falha(e); }
  for(const t in FIS_TIPOS){ const r = fs.resumos[t] && fs.resumos[t].resumo, el=$('sbFisN-'+t), n = r ? (r.pend||0)+(r.atr||0) : 0;
    if(el){ el.textContent = n || ''; el.className = r && r.atr ? 'alerta' : ''; el.title = n ? `${r.pend||0} pendente(s) e ${r.atr||0} ocorrência(s) em ${r.aba||'a aba atual'}` : ''; } }
}
async function fisCarregarTipo(tipo){
  try{
    const d = await api('fiscal?tipo='+tipo); if(fs.tipo!==tipo) return;
    fs.dados[tipo] = { historico: d.historico, versoes: new Map(d.atual ? [[d.atual.id, d.atual]] : []) };
    if(!fs.verId[tipo] || !d.historico.some(h=>h.id===fs.verId[tipo])) fs.verId[tipo] = d.atual ? d.atual.id : null;
    await fisGarantirVersao(tipo);
  }catch(e){ if(!e.silent){ falha(e); $('fisView').innerHTML='<div class="nodata">Não consegui carregar. Recarregue a página.</div>'; } return; }
  if(fs.tipo===tipo) fisDesenharTipo();
}
async function fisGarantirVersao(tipo){
  const D = fs.dados[tipo], id = fs.verId[tipo];
  if(id && !D.versoes.has(id)) D.versoes.set(id, await api('fiscal?id='+id));
}
const fisVersao = () => { const D=fs.dados[fs.tipo]; return D && fs.verId[fs.tipo] ? D.versoes.get(fs.verId[fs.tipo]) : null; };

/* ---------- tela inicial do fiscal ---------- */
function fisBarra(r){
  const t = (r.ok||0)+(r.pend||0)+(r.atr||0)+(r.na||0);
  if(!t) return '';
  const p = k => (100*(r[k]||0)/t).toFixed(1)+'%';
  return `<div class="fisbar"><i class="ok" style="width:${p('ok')}"></i><i class="pend" style="width:${p('pend')}"></i><i class="atr" style="width:${p('atr')}"></i><i class="na" style="width:${p('na')}"></i></div>`;
}
function fisDesenharHome(){
  if(!fs.resumos){ return; }
  const tot = { ok:0, pend:0, atr:0 }, envs = Object.values(fs.resumos).filter(Boolean);
  envs.forEach(x=>{ const r=x.resumo||{}; ['ok','pend','atr'].forEach(k=>tot[k]+=r[k]||0); });
  const k = (l,v,d,c,ic) => `<div class="okpi" style="--c:${c}"><div class="oic">${ICON[ic]}</div><div class="ol">${l}</div><div class="ov">${v}</div><div class="od">${d}</div></div>`;
  $('fisHome').innerHTML = `<div class="okpis">
      ${k('Planilhas no painel', `${envs.length} de 3`, envs.length===3 ? 'os três controles estão no ar' : 'envie as que faltam abaixo', '#566BAF', 'upload')}
      ${k('Concluídos', tot.ok.toLocaleString('pt-BR'), 'enviados, entregues ou sem movimento', '#34c759', 'check')}
      ${k('Pendentes', tot.pend.toLocaleString('pt-BR'), 'a enviar, a apurar ou faltam entregar', '#ff9500', 'cal')}
      ${k('Ocorrências', `<span class="${tot.atr?'neg':''}">${tot.atr.toLocaleString('pt-BR')}</span>`, 'marcadas como ocorrência ou com problema', '#d70015', 'alert')}
    </div>
    <div class="sec2"><h2>Controles</h2><span>números do mês mais recente de cada planilha</span></div>
    <div class="cards fiscards">${Object.entries(FIS_TIPOS).map(([t,T])=>{
      const x = fs.resumos[t], r = x && x.resumo || {}, R = (FIS_PERFIL[t]||{}).rot || FIS_ROT_PADRAO;
      return `<a class="ecard" href="#fiscal/${t}" style="--c:${T.cor}">
        <div class="t"><div class="av" style="--c:${T.cor}">${ICON[T.ic]}</div><div style="min-width:0"><h2>${esc(T.nome)}</h2><div class="meta">${x ? (r.aba ? 'Aba '+esc(r.aba)+' · ' : '')+esc(x.arquivo) : esc(T.desc)}</div></div></div>
        ${x ? `<div class="mk fismk"><div><span>${esc(R.ok)}</span><b class="ok">${r.ok||0}</b></div><div><span>${esc(R.pend)}</span><b class="pend">${r.pend||0}</b></div><div><span>${esc(R.atr)}</span><b class="atr">${r.atr||0}</b></div></div>${fisBarra(r)}`
            : `<div class="nodata">Nenhuma planilha enviada ainda</div>`}
        <div class="ft"><span>${x ? 'Atualizado em '+esc(dataBR(x.enviadoEm)) : 'Clique para enviar a planilha'}</span><span class="go">Abrir →</span></div></a>`; }).join('')}</div>`;
}

/* ---------- tela de um controle ---------- */
function fisAbaAtual(v){
  const abas = v.dados.abas;
  let ai = abas.findIndex(a=>a.nome===fs.aba[fs.tipo]); if(ai<0) ai = fisAbaPadrao(abas);
  fs.aba[fs.tipo] = abas[ai].nome; return ai;
}
function fisDesenharTipo(){
  const D = fs.dados[fs.tipo]; if(!D) return;
  const ul = $('fisHist'); ul.innerHTML = '';
  if(!D.historico.length) ul.innerHTML = '<li class="none">Nenhum envio ainda. A primeira planilha aparece aqui.</li>';
  D.historico.forEach((h,i)=>{
    const li=document.createElement('li'); li.className = h.id===fs.verId[fs.tipo] ? 'on' : '';
    const r = h.resumo||{};
    li.innerHTML = `<div class="n"><b></b><small>${esc(dataBR(h.enviadoEm))} · ${r.abas||0} aba(s)</small></div>${i===0?'<span class="tag">atual</span>':''}<button class="x" title="Apagar versão">×</button>`;
    li.querySelector('b').textContent = h.arquivo || 'planilha';
    li.onclick = async ev => { if(ev.target.closest('.x')) return; fs.verId[fs.tipo]=h.id; fs.aba[fs.tipo]=null;
      try{ await fisGarantirVersao(fs.tipo); }catch(e){ return falha(e); } fisDesenharTipo(); };
    li.querySelector('.x').onclick = () => fisApagar(h);
    ul.append(li);
  });
  const v = fisVersao();
  if(!v){ fisAbasLateral(); $('fisView').innerHTML = `<div class="empty"><b>Nenhuma planilha de ${esc(FIS_TIPOS[fs.tipo].nome.toLowerCase())} ainda</b>Baixe a planilha do SharePoint (Arquivo → Salvar como → Baixar uma cópia) e arraste no quadro acima.</div>`; return; }
  const abas = v.dados.abas, ai = fisAbaAtual(v);
  fisAbasLateral();
  const a = abas[ai], X = fisAnalisar(a, fs.tipo), R = X.rot;
  const antiga = D.historico[0] && v.id!==D.historico[0].id;
  const sv = X.status.length===1 ? X.status[0] : -1;
  // filtros
  const q = norm(fs.q), filtradas = [];
  a.linhas.forEach((l,i)=>{
    if(!X.valida[i]) return;
    if(fs.emp && X.emp>=0 && l[X.emp]!==fs.emp) return;
    if(fs.resp && X.resp>=0 && l[X.resp]!==fs.resp) return;
    if(fs.sv && sv>=0 && (l[sv]||'(em branco)')!==fs.sv) return;
    if(fs.cls && (X.matriz ? !X.tem[i].has(fs.cls) : X.cls[i]!==fs.cls)) return;
    if(q && !norm(l.join(' ')).includes(q)) return;
    filtradas.push(i);
  });
  const cnt = { ok:0, pend:0, atr:0, na:0 };
  filtradas.forEach(i=>{ if(X.matriz) X.cel[i].forEach(k=>{ if(k) cnt[k]++; }); else if(X.cls[i]) cnt[X.cls[i]]++; });
  const lista = col => col>=0 ? [...new Set(a.linhas.map(l=>l[col]).filter(Boolean))].sort((x,y)=>x.localeCompare(y,'pt-BR')) : [];
  const empresas = lista(X.emp), resps = lista(X.resp);
  const somas = X.money.map(i=>[a.cab[i], filtradas.reduce((t,r)=>{ const n=fisNum(a.linhas[r][i]); return t+(isNaN(n)?0:n); },0)]);
  const k = (l,v,c,cls) => `<button type="button" class="fiskpi${cls && fs.cls===cls?' on':''}" ${cls?`data-cls="${cls}"`:''} style="--c:${c}"><span>${l}</span><b>${v}</b></button>`;
  const temStatus = X.status.length>0, nEmp = X.valida.filter(Boolean).length;
  const sel = (id, rot, vals, atual, cont) => vals.length>1 ? `<select id="${id}" title="${esc(rot)}"><option value="">${esc(rot)}: todos</option>${vals.map(e=>`<option value="${esc(e)}"${e===atual?' selected':''}>${esc(e)}${cont?` (${cont.get(e)})`:''}</option>`).join('')}</select>` : '';
  const svVals = sv>=0 ? [...X.valores.keys()].sort((x,y)=>X.valores.get(y)-X.valores.get(x)) : [];
  const celula = (l, r, i) => {
    const v = l[i]||'', j = X.status.indexOf(i);
    if(j>=0 && X.valida[r]){ const c = X.cel[r][j]; if(c){ const txt = v ? (X.P && fs.tipo==='obrigacoes' && c==='ok' && fisData(v) ? '✓ '+v : v) : X.vazio(l);
        return `<td><span class="fisst ${c}${v?'':' vazio'}">${esc(txt)}</span></td>`; } }
    return `<td class="${X.money.includes(i)||(v && !isNaN(fisNum(v)) && v.length<12)?'num':''}${i===X.emp?' emp':''}" title="${v.length>40?esc(v):''}">${esc(v)}</td>`;
  };
  $('fisView').innerHTML = `
    ${antiga ? `<div class="fisaviso">Você está vendo uma versão antiga (${esc(dataBR(v.enviadoEm))}). <a href="#" data-atual>Voltar para a atual</a></div>` : ''}
    ${abas.length>1 ? `<div class="fisabas" role="tablist">${abas.map((x,i)=>{ const at=fisAnalisar(x, fs.tipo).cont.atr;
        return `<button type="button" data-aba="${i}" class="${i===ai?'on':''}">${esc(x.nome)}${at?`<em>${at}</em>`:''}</button>`; }).join('')}</div>` : ''}
    <div class="fiscard">
      ${a.titulo.length ? `<div class="fistit">${a.titulo.map(t=>`<div>${esc(t)}</div>`).join('')}</div>` : ''}
      <div class="fiskpis">
        ${k('Empresas', fisTemFiltro() ? `${filtradas.length.toLocaleString('pt-BR')} <small>de ${nEmp.toLocaleString('pt-BR')}</small>` : nEmp.toLocaleString('pt-BR'), '#566BAF', '')}
        ${temStatus ? k(esc(R.ok), cnt.ok.toLocaleString('pt-BR'), '#34c759', 'ok') + k(esc(R.pend), cnt.pend.toLocaleString('pt-BR'), '#ff9500', 'pend') + k(esc(R.atr), cnt.atr.toLocaleString('pt-BR'), '#d70015', 'atr') + (cnt.na||fs.cls==='na' ? k(esc(R.na), cnt.na.toLocaleString('pt-BR'), '#8e8e93', 'na') : '') : ''}
        ${somas.map(([n,s])=>k(esc(n), brl(s), '#902884', '')).join('')}
      </div>
      <div class="fisfil">
        <label class="fisbusca"><span>${ICON.search}</span><input id="fisQ" type="search" placeholder="Buscar empresa, CNPJ, observação…" value="${esc(fs.q)}" autocomplete="off"></label>
        ${sel('fisEmp', X.emp>=0 ? a.cab[X.emp] : '', empresas, fs.emp)}
        ${sel('fisResp', X.resp>=0 ? a.cab[X.resp] : '', resps, fs.resp)}
        ${sel('fisSv', sv>=0 ? a.cab[sv] : '', svVals, fs.sv, X.valores)}
        ${fisTemFiltro() ? '<button type="button" class="btn sm" id="fisLimpar">Limpar filtros</button>' : ''}
        <span class="fisinfo">${esc(v.arquivo)} · ${esc(dataBR(v.enviadoEm))}</span>
      </div>
      ${filtradas.length ? `<div class="fisscroll"><table class="fistab"><thead><tr>${a.cab.map((h,i)=>`<th class="${X.money.includes(i)?'num':''}">${esc(h)}</th>`).join('')}</tr></thead><tbody>${
        filtradas.slice(0, FIS_LIM_RENDER).map(r=>{ const l=a.linhas[r];
          return `<tr class="${X.cls[r]?'r-'+X.cls[r]:''}${X.valida[r]?'':' extra'}">${a.cab.map((_,i)=>celula(l, r, i)).join('')}</tr>`; }).join('')
      }</tbody></table></div>${filtradas.length>FIS_LIM_RENDER?`<small class="hint">Mostrando ${FIS_LIM_RENDER} de ${filtradas.length.toLocaleString('pt-BR')} linhas. Use a busca ou os filtros para achar o resto.</small>`:''}`
      : '<div class="nodata">Nenhuma linha com esses filtros.</div>'}
      ${temStatus ? `<small class="hint">${X.matriz ? 'Os números contam cada declaração; clicar num número mostra as empresas que têm pelo menos uma nessa situação. ' : ''}${fisLegenda(fs.tipo, X)}</small>` : ''}
    </div>`;
  // a barra de meses mostra o mês aberto
  const barra = $('fisView').querySelector('.fisabas'), on = barra && barra.querySelector('.on');
  if(on) barra.scrollLeft = on.offsetLeft - barra.clientWidth/2 + on.offsetWidth/2;
}
function fisLegenda(tipo, X){
  if(!X.P) return 'A situação é lida das colunas com status (ok, pago, entregue, pendente, atrasado…).';
  if(tipo==='obrigacoes') return 'Data na célula = entregue. Dispensada, Sem I.E, Matriz ou Simples = não se aplica. Célula em branco = falta entregar.';
  if(tipo==='fechamento') return 'Enviado e Sem Movimento contam como concluídos; A apurar, Apurado e Conferido como em andamento; Apuração Suspensa, Próxima Apuração e Não é nossa ficam à parte. Status em branco = a apurar.';
  return 'Enviado conta como concluído; Salvo e Emitido como a enviar; Ocorrência à parte. Status em branco = a enviar, exceto quem paga em débito automático.';
}
function fisAbasLateral(){
  const box = $('sbFisAbas'), v = fs.tipo ? fisVersao() : null;
  $('sbFisAbasT').parentElement.hidden = !v || v.dados.abas.length<2;
  box.innerHTML = '';
  if(!v || v.dados.abas.length<2) return;
  // mais recentes primeiro
  v.dados.abas.map((a,i)=>[a,i]).reverse().forEach(([a,i])=>{ const at = fisAnalisar(a, fs.tipo).cont.atr;
    const b=document.createElement('a'); b.href='#'; b.className='sbi'+(a.nome===fs.aba[fs.tipo]?' on':''); b.dataset.aba=i;
    b.innerHTML = `${ICON.table}<span>${esc(a.nome)}</span>${at?`<em class="alerta">${at}</em>`:''}`; box.append(b); });
}

/* ---------- eventos ---------- */
$('fisTabs').onclick = e => { const b=e.target.closest('button'); if(b) location.hash = 'fiscal'+(b.dataset.t?'/'+b.dataset.t:''); };
document.querySelectorAll('#sbFis [data-fis]').forEach(a=>a.addEventListener('click', ()=>fecharLateralMobile()));
$('sbFisAbas').onclick = e => { const b=e.target.closest('[data-aba]'); if(!b) return; e.preventDefault(); fecharLateralMobile(); fisTrocarAba(+b.dataset.aba); };
function fisTrocarAba(i){ const v=fisVersao(); if(!v) return; fs.aba[fs.tipo]=v.dados.abas[i].nome; fisLimparFiltros(); fisDesenharTipo(); }
$('fisView').addEventListener('click', e=>{
  const ab = e.target.closest('[data-aba]'); if(ab) return fisTrocarAba(+ab.dataset.aba);
  const kp = e.target.closest('[data-cls]'); if(kp){ const c=kp.dataset.cls; fs.cls = fs.cls===c ? '' : c; return fisDesenharTipo(); }
  if(e.target.closest('#fisLimpar')){ fisLimparFiltros(); return fisDesenharTipo(); }
  if(e.target.closest('[data-atual]')){ e.preventDefault(); const D=fs.dados[fs.tipo]; fs.verId[fs.tipo]=D.historico[0].id; fs.aba[fs.tipo]=null; return fisDesenharTipo(); }
});
let fisQT = null;
$('fisView').addEventListener('input', e=>{
  if(e.target.id!=='fisQ') return;
  clearTimeout(fisQT); fisQT = setTimeout(()=>{ fs.q = e.target.value; const pos = e.target.selectionStart; fisDesenharTipo(); const n=$('fisQ'); if(n){ n.focus(); try{ n.setSelectionRange(pos,pos); }catch(_){} } }, 220);
});
$('fisView').addEventListener('change', e=>{ const m = { fisEmp:'emp', fisResp:'resp', fisSv:'sv' }[e.target.id]; if(m){ fs[m] = e.target.value; fisDesenharTipo(); } });

async function fisEnviar(file){
  if(!fs.tipo || fs.ocupado || !file) return;
  const tipo = fs.tipo;
  fs.ocupado = true; $('fisDrop').classList.add('busy'); $('fisDropT').textContent = 'Lendo '+file.name+'…';
  try{
    if(file.size > 40*1024*1024) throw new Error('Arquivo grande demais (máx. 40 MB).');
    await carregarXLSX();
    const wb = XLSX.read(await file.arrayBuffer(), { type:'array', cellNF:true });
    const dados = fisLerPlanilha(wb);
    const corpoJson = JSON.stringify(dados);
    if(corpoJson.length > 4e6) throw new Error('A planilha tem conteúdo demais para enviar de uma vez (máx. ~4 MB de texto). Apague abas antigas ou que não precisam aparecer e tente de novo.');
    $('fisDropT').textContent = 'Salvando…';
    const r = await api('fiscal', { method:'POST', body:{ tipo, arquivo:file.name, resumo:fisResumo(dados, tipo), dados } });
    fs.verId[tipo] = r.id; fs.aba[tipo] = null;
    if(fs.dados[tipo]) fs.dados[tipo].versoes.set(r.id, { ...r, dados });
    toast(`${FIS_TIPOS[tipo].nome}: ${dados.abas.length} aba(s) atualizada(s)`);
    await Promise.all([fisCarregarTipo(tipo), fisCarregarResumos()]);
  }catch(e){ if(!e.silent) toast('Não consegui ler essa planilha. '+e.message); console.error(e); }
  fs.ocupado = false; $('fisDrop').classList.remove('busy'); $('fisDropT').textContent = 'Arraste a planilha atualizada aqui';
}
async function fisApagar(h){
  const D = fs.dados[fs.tipo];
  if(!await confirmar('Apagar esta versão?', `${h.arquivo||'Planilha'} enviada em ${dataBR(h.enviadoEm)} sai do histórico.`+(D.historico[0]?.id===h.id?' A versão anterior volta a ser a atual.':''))) return;
  try{
    await api('fiscal?id='+h.id, { method:'DELETE' }); D.versoes.delete(h.id);
    if(fs.verId[fs.tipo]===h.id) fs.verId[fs.tipo]=null;
    toast('Versão apagada'); await Promise.all([fisCarregarTipo(fs.tipo), fisCarregarResumos()]);
  }catch(e){ falha(e); }
}
$('fisDrop').onclick = () => $('fisFile').click();
$('fisFile').onchange = e => { const f=e.target.files[0]; e.target.value=''; fisEnviar(f); };
const fisPodeSoltar = () => !$('v-fiscal').hidden && fs.tipo;
['dragover','dragenter'].forEach(ev=>document.addEventListener(ev, ()=>{ if(fisPodeSoltar()) $('fisDrop').classList.add('over'); }));
['dragleave','drop'].forEach(ev=>document.addEventListener(ev, ()=>$('fisDrop').classList.remove('over')));
document.addEventListener('drop', e=>{ const f=e.dataTransfer && e.dataTransfer.files[0]; if(f && fisPodeSoltar()) fisEnviar(f); });
