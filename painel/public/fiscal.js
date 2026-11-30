/* Setor fiscal (só o consultor): parcelamentos, fechamento fiscal e obrigações acessórias.
   Cada controle é uma planilha do Excel/SharePoint. Ela é lida aqui no navegador (todas as abas visíveis),
   vira uma tabela com busca, filtros e destaque de situação, e o servidor guarda as versões enviadas. */
const FIS_TIPOS = {
  parcelamento: { nome:'Parcelamentos', ic:'coin', cor:'#902884', desc:'Parcelamentos em andamento, parcelas pagas e em aberto.' },
  fechamento:   { nome:'Fechamento fiscal', ic:'check', cor:'#566BAF', desc:'Andamento do fechamento fiscal de cada empresa no mês.' },
  obrigacoes:   { nome:'Obrigações acessórias', ic:'doc', cor:'#0F7C86', desc:'Declarações e obrigações acessórias: o que foi entregue e o que falta.' },
};
const fs = { tipo:'', resumos:null, dados:{}, verId:{}, aba:{}, q:'', emp:'', cls:'', ocupado:false };
const FIS_LIM_RENDER = 1500;

/* ---------- situação de uma célula: ok / pendente / atrasado ---------- */
function fisClasse(v){
  if(!v || v.length > 40) return '';
  const t = norm(v).trim();
  if(!t) return '';
  if(/\b(atrasad|vencid|rescindid|cancelad|indeferid|irregular|erro|nao entregue|nao pago|nao paga|nao enviad|nao transmitid|excluid|em atraso)/.test(t)) return 'atr';
  if(/\b(pendent|em aberto|aberto|aberta|aguardando|aguarda|falta|andamento|a fazer|a entregar|a pagar|a enviar|em analise|parcial|nao iniciad|a vencer)/.test(t)) return 'pend';
  if(/^(ok|sim|x|✓|✔|☑|feito|feita|pago|paga|pagos|pagas)$/.test(t)) return 'ok';
  if(/^(pago |paga |quitad|entregue|transmitid|enviad|conclu|finalizad|em dia|regular$|deferid|baixad|dispensad|sem movimento|s\/ ?movimento|apurad|fechad|declarad|retificad|consolidad|liquidad)/.test(t)) return 'ok';
  return '';
}
const FIS_CLS_NOME = { ok:'Em dia / concluído', pend:'Pendente', atr:'Atrasado' };
const fisNum = s => { if(s==null || s==='') return NaN; const t = String(s).replace(/R\$|\s|%/g,''); if(!/^-?[\d.]*,?\d+$/.test(t) && !/^-?\d+(\.\d+)?$/.test(t)) return NaN; return /,/.test(t) ? +t.replace(/\./g,'').replace(',','.') : +t; };
const fisData = s => { const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(s||'').trim()); return m ? m[3]+'-'+m[2]+'-'+m[1] : null; };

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
  // linha de cabeçalho: a que tem mais textos entre as primeiras 25
  // pontua textos curtos que não são números, datas nem situações (ok, pago, pendente…); nomes típicos de coluna valem mais
  const ehTexto = v => v && v.length<=60 && isNaN(fisNum(v)) && !fisData(v) && !fisClasse(v);
  const CAB_TIPICO = /^(empresa|cliente|cnpj|cpf|razao|nome|status|situacao|valor|data|venc|prazo|competencia|mes|obs|responsavel|regime|tributacao|orgao|modalidade|parcela|n[ºo°]|numero|tipo|declaracao|obrigacao|periodo)/;
  let hr=-1, best=1;
  for(let r=0; r<Math.min(25, g.length); r++){
    const txt=[...new Set(g[r].filter(ehTexto))], n = txt.length + txt.filter(v=>CAB_TIPICO.test(norm(v))).length;
    if(n>best){ best=n; hr=r; }
  }
  let cab = hr>=0 ? g[hr].slice() : g[0].map((_,i)=>XLSX.utils.encode_col(rg.s.c+i)), dois = false;
  // cabeçalho em duas linhas (ex.: mês na de cima, item na de baixo)
  if(hr>0){
    const cima = g[hr-1], dist = new Set(cima.filter(Boolean));
    if(dist.size>=2 && cima.filter(Boolean).length < g[hr].length && (dois = true)) cab = cab.map((v,i)=> cima[i] && cima[i]!==v ? (v ? cima[i]+' · '+v : cima[i]) : v);
  }
  const titulo = g.slice(0, Math.max(0, hr - (dois ? 1 : 0))).map(l=>[...new Set(l.filter(Boolean))].join(' · ')).filter(Boolean).slice(0,3);
  let linhas = g.slice(hr+1).filter(l=>l.some(Boolean));
  // tira colunas vazias e linhas que repetem o cabeçalho
  const usa = cab.map((h,i)=> !!h || linhas.some(l=>l[i]));
  cab = cab.filter((_,i)=>usa[i]).map((h,i)=>h || 'Coluna '+(i+1));
  linhas = linhas.map(l=>l.filter((_,i)=>usa[i])).filter(l=>l.join('|')!==cab.join('|'));
  if(!linhas.length || !cab.length) return null;
  return { nome, titulo, cab, linhas: linhas.slice(0, 6000) };
}
function fisLerPlanilha(wb){
  const info = (wb.Workbook && wb.Workbook.Sheets) || [];
  const abas = [];
  wb.SheetNames.forEach((n,i)=>{ if(info[i] && info[i].Hidden) return; const a = fisLerAba(wb.Sheets[n], n); if(a) abas.push(a); });
  if(!abas.length) throw new Error('Não encontrei nenhuma aba com dados nessa planilha.');
  return { abas: abas.slice(0, 40) };
}

/* ---------- análise de uma aba: colunas de situação, empresa, vencimento e valores ---------- */
const fisAnalises = new WeakMap();
function fisAnalisar(a){
  if(fisAnalises.has(a)) return fisAnalises.get(a);
  const n = a.cab.length, hoje = hojeISO();
  const nh = a.cab.map(norm);
  const status = [], money = [];
  let emp = -1, venc = -1;
  for(let i=0; i<n; i++){
    const vals = a.linhas.map(l=>l[i]).filter(Boolean);
    const comCls = vals.filter(v=>fisClasse(v)).length;
    if(/status|situa|entreg|pago|andamento|feito|conclu|transmi|enviad|baixa/.test(nh[i]) && comCls) status.push(i);
    else if(vals.length>=2 && comCls/vals.length>=.5) status.push(i);
    if(emp<0 && /empresa|cliente|razao|contribuinte|^nome|fantasia/.test(nh[i])) emp=i;
    if(venc<0 && /venc|prazo|data limite|vencto/.test(nh[i]) && vals.some(fisData)) venc=i;
    if(/valor|saldo|parcela|total|montante|debito|divida|pago|principal|multa|juros/.test(nh[i]) && !/qtd|quant|n[ºo°]|numero|data/.test(nh[i])){
      const nums = vals.map(fisNum).filter(x=>!isNaN(x));
      if(nums.length>=1 && nums.length>=vals.length*.6 && vals.some(v=>/,\d{2}$|R\$/.test(v))) money.push(i);
    }
  }
  if(emp<0){ // primeira coluna com textos variados
    for(let i=0; i<n && emp<0; i++){ const vs=a.linhas.map(l=>l[i]).filter(v=>v && isNaN(fisNum(v)) && !fisData(v) && !fisClasse(v)); if(vs.length>=a.linhas.length*.5 && new Set(vs).size>1) emp=i; }
  }
  const rank = { '':0, ok:1, pend:2, atr:3 };
  // matriz (empresa × meses ou × declarações): conta cada item; lista comum: conta cada linha pela pior situação
  const matriz = status.length >= 3, cont = { ok:0, pend:0, atr:0 }, tem = [];
  const linhas = a.linhas.map(l=>{
    let c = ''; const t = new Set();
    for(const i of status){ const k=fisClasse(l[i]); if(k){ t.add(k); if(matriz) cont[k]++; } if(rank[k]>rank[c]) c=k; }
    // vencimento passado e sem baixa: atrasado
    if(venc>=0 && status.length && c!=='ok'){ const d=fisData(l[venc]); if(d && d<hoje){ c='atr'; t.add('atr'); } }
    if(!matriz && c) cont[c]++;
    tem.push(t);
    return c;
  });
  const r = { status, emp, venc, money: money.slice(0,3), cls: linhas, matriz, cont, tem };
  fisAnalises.set(a, r);
  return r;
}
function fisResumo(dados){
  const r = { abas: dados.abas.length, linhas:0, ok:0, pend:0, atr:0 };
  for(const a of dados.abas){ const x=fisAnalisar(a); r.linhas += a.linhas.length; for(const k of ['ok','pend','atr']) r[k] += x.cont[k]; }
  return r;
}

/* ---------- navegação ---------- */
async function abrirFiscal(tipo){
  if(tipo && !FIS_TIPOS[tipo]) tipo='';
  fs.tipo = tipo; fs.q=''; fs.emp=''; fs.cls='';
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
  for(const t in FIS_TIPOS){ const r = fs.resumos[t] && fs.resumos[t].resumo, el=$('sbFisN-'+t); if(el){ el.textContent = r && r.atr ? r.atr : ''; el.className = r && r.atr ? 'alerta' : ''; } }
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
  const t = (r.ok||0)+(r.pend||0)+(r.atr||0);
  if(!t) return '';
  const p = k => (100*r[k]/t).toFixed(1)+'%';
  return `<div class="fisbar"><i class="ok" style="width:${p('ok')}"></i><i class="pend" style="width:${p('pend')}"></i><i class="atr" style="width:${p('atr')}"></i></div>`;
}
function fisDesenharHome(){
  if(!fs.resumos){ return; }
  const tot = { ok:0, pend:0, atr:0 }, envs = Object.values(fs.resumos).filter(Boolean);
  envs.forEach(x=>{ const r=x.resumo||{}; ['ok','pend','atr'].forEach(k=>tot[k]+=r[k]||0); });
  const k = (l,v,d,c,ic) => `<div class="okpi" style="--c:${c}"><div class="oic">${ICON[ic]}</div><div class="ol">${l}</div><div class="ov">${v}</div><div class="od">${d}</div></div>`;
  $('fisHome').innerHTML = `<div class="okpis">
      ${k('Planilhas enviadas', `${envs.length} de 3`, envs.length===3 ? 'todos os controles no ar' : 'envie as que faltam abaixo', '#566BAF', 'upload')}
      ${k('Em dia / concluídos', tot.ok.toLocaleString('pt-BR'), 'itens marcados como ok, pago ou entregue', '#34c759', 'check')}
      ${k('Pendentes', tot.pend.toLocaleString('pt-BR'), 'em aberto, aguardando ou em andamento', '#ff9500', 'cal')}
      ${k('Atrasados', `<span class="${tot.atr?'neg':''}">${tot.atr.toLocaleString('pt-BR')}</span>`, 'vencidos, em atraso ou não entregues', '#d70015', 'alert')}
    </div>
    <div class="cards fiscards">${Object.entries(FIS_TIPOS).map(([t,T])=>{
      const x = fs.resumos[t], r = x && x.resumo || {};
      return `<a class="ecard" href="#fiscal/${t}" style="--c:${T.cor}">
        <div class="t"><div class="av" style="--c:${T.cor}">${ICON[T.ic]}</div><div style="min-width:0"><h2>${esc(T.nome)}</h2><div class="meta">${x ? esc(x.arquivo) : esc(T.desc)}</div></div></div>
        ${x ? `<div class="mk fismk"><div><span>Em dia</span><b class="ok">${r.ok||0}</b></div><div><span>Pendentes</span><b class="pend">${r.pend||0}</b></div><div><span>Atrasados</span><b class="atr">${r.atr||0}</b></div></div>${fisBarra(r)}`
            : `<div class="nodata">Nenhuma planilha enviada ainda</div>`}
        <div class="ft"><span>${x ? 'Atualizado em '+esc(dataBR(x.enviadoEm)) : 'Clique para enviar a planilha'}</span><span class="go">Abrir →</span></div></a>`; }).join('')}</div>`;
}

/* ---------- tela de um controle ---------- */
function fisDesenharTipo(){
  const D = fs.dados[fs.tipo]; if(!D) return;
  const ul = $('fisHist'); ul.innerHTML = '';
  if(!D.historico.length) ul.innerHTML = '<li class="none">Nenhum envio ainda. A primeira planilha aparece aqui.</li>';
  D.historico.forEach((h,i)=>{
    const li=document.createElement('li'); li.className = h.id===fs.verId[fs.tipo] ? 'on' : '';
    const r = h.resumo||{};
    li.innerHTML = `<div class="n"><b></b><small>${esc(dataBR(h.enviadoEm))} · ${r.abas||0} aba(s) · ${(r.linhas||0).toLocaleString('pt-BR')} linhas</small></div>${i===0?'<span class="tag">atual</span>':''}<button class="x" title="Apagar versão">×</button>`;
    li.querySelector('b').textContent = h.arquivo || 'planilha';
    li.onclick = async ev => { if(ev.target.closest('.x')) return; fs.verId[fs.tipo]=h.id; fs.aba[fs.tipo]=null;
      try{ await fisGarantirVersao(fs.tipo); }catch(e){ return falha(e); } fisDesenharTipo(); };
    li.querySelector('.x').onclick = () => fisApagar(h);
    ul.append(li);
  });
  const v = fisVersao();
  fisAbasLateral();
  if(!v){ $('fisView').innerHTML = `<div class="empty"><b>Nenhuma planilha de ${esc(FIS_TIPOS[fs.tipo].nome.toLowerCase())} ainda</b>Baixe a planilha do SharePoint (Arquivo → Salvar como → Baixar uma cópia) e arraste no quadro acima.</div>`; return; }
  const abas = v.dados.abas;
  let ai = abas.findIndex(a=>a.nome===fs.aba[fs.tipo]); if(ai<0) ai=0; fs.aba[fs.tipo]=abas[ai].nome;
  const a = abas[ai], X = fisAnalisar(a);
  const antiga = D.historico[0] && v.id!==D.historico[0].id;
  // filtros
  const q = norm(fs.q), filtradas = [];
  a.linhas.forEach((l,i)=>{
    if(fs.emp && X.emp>=0 && l[X.emp]!==fs.emp) return;
    if(fs.cls && (X.matriz ? !X.tem[i].has(fs.cls) : X.cls[i]!==fs.cls)) return;
    if(q && !norm(l.join(' ')).includes(q)) return;
    filtradas.push(i);
  });
  const cnt = { ok:0, pend:0, atr:0 };
  filtradas.forEach(i=>{ if(!X.matriz){ const c=X.cls[i]; if(c) cnt[c]++; return; }
    for(const j of X.status){ const c=fisClasse(a.linhas[i][j]); if(c) cnt[c]++; } if(X.tem[i].has('atr') && !X.status.some(j=>fisClasse(a.linhas[i][j])==='atr')) cnt.atr++; });
  const empresas = X.emp>=0 ? [...new Set(a.linhas.map(l=>l[X.emp]).filter(Boolean))].sort((x,y)=>x.localeCompare(y,'pt-BR')) : [];
  const somas = X.money.map(i=>[a.cab[i], filtradas.reduce((t,r)=>{ const n=fisNum(a.linhas[r][i]); return t+(isNaN(n)?0:n); },0)]);
  const k = (l,v,c,cls) => `<button type="button" class="fiskpi${cls!=null && fs.cls===cls?' on':''}" ${cls!=null?`data-cls="${cls}"`:''} style="--c:${c}"><span>${l}</span><b>${v}</b></button>`;
  const temStatus = X.status.length>0;
  $('fisView').innerHTML = `
    ${antiga ? `<div class="fisaviso">Você está vendo uma versão antiga (${esc(dataBR(v.enviadoEm))}). <a href="#" data-atual>Voltar para a atual</a></div>` : ''}
    ${abas.length>1 ? `<div class="fisabas" role="tablist">${abas.map((x,i)=>{ const at=fisAnalisar(x).cont.atr;
        return `<button type="button" data-aba="${i}" class="${i===ai?'on':''}">${esc(x.nome)}${at?`<em>${at}</em>`:''}</button>`; }).join('')}</div>` : ''}
    <div class="fiscard">
      ${a.titulo.length ? `<div class="fistit">${a.titulo.map(t=>`<div>${esc(t)}</div>`).join('')}</div>` : ''}
      <div class="fiskpis">
        ${k('Linhas', fs.q||fs.emp||fs.cls ? `${filtradas.length.toLocaleString('pt-BR')} <small>de ${a.linhas.length.toLocaleString('pt-BR')}</small>` : a.linhas.length.toLocaleString('pt-BR'), '#566BAF', '')}
        ${temStatus ? k('Em dia', cnt.ok.toLocaleString('pt-BR'), '#34c759', 'ok') + k('Pendentes', cnt.pend.toLocaleString('pt-BR'), '#ff9500', 'pend') + k('Atrasados', cnt.atr.toLocaleString('pt-BR'), '#d70015', 'atr') : ''}
        ${somas.map(([n,s])=>k(esc(n), brl(s), '#902884', null)).join('')}
      </div>
      <div class="fisfil">
        <label class="fisbusca"><span>${ICON.search}</span><input id="fisQ" type="search" placeholder="Buscar em ${esc(a.nome)}" value="${esc(fs.q)}" autocomplete="off"></label>
        ${empresas.length>1 ? `<select id="fisEmp" title="${esc(a.cab[X.emp])}"><option value="">${esc(a.cab[X.emp])}: todas</option>${empresas.map(e=>`<option${e===fs.emp?' selected':''}>${esc(e)}</option>`).join('')}</select>` : ''}
        ${fs.q||fs.emp||fs.cls ? '<button type="button" class="btn sm" id="fisLimpar">Limpar filtros</button>' : ''}
        <span class="fisinfo">${esc(v.arquivo)} · ${esc(dataBR(v.enviadoEm))}</span>
      </div>
      ${filtradas.length ? `<div class="fisscroll"><table class="fistab"><thead><tr>${a.cab.map((h,i)=>`<th class="${X.money.includes(i)?'num':''}">${esc(h)}</th>`).join('')}</tr></thead><tbody>${
        filtradas.slice(0, FIS_LIM_RENDER).map(r=>{ const l=a.linhas[r];
          return `<tr class="${X.cls[r]?'r-'+X.cls[r]:''}">${a.cab.map((_,i)=>{ const v=l[i]||'', c=fisClasse(v);
            const st = c && (X.status.includes(i) || v.length<=20);
            return `<td class="${X.money.includes(i)||(!isNaN(fisNum(v))&&v.length<20)?'num':''}${i===X.emp?' emp':''}">${st?`<span class="fisst ${c}">${esc(v)}</span>`:esc(v)}</td>`; }).join('')}</tr>`; }).join('')
      }</tbody></table></div>${filtradas.length>FIS_LIM_RENDER?`<small class="hint">Mostrando ${FIS_LIM_RENDER} de ${filtradas.length.toLocaleString('pt-BR')} linhas. Use a busca ou os filtros para achar o resto.</small>`:''}`
      : '<div class="nodata">Nenhuma linha com esses filtros.</div>'}
      ${temStatus ? `<small class="hint">${X.matriz ? 'Os números contam cada item da tabela; o filtro mostra as linhas que têm pelo menos um item nessa situação. ' : ''}A situação é lida das colunas ${X.status.map(i=>'"'+esc(a.cab[i])+'"').slice(0,4).join(', ')}${X.status.length>4?'…':''}${X.venc>=0?`; o que tem "${esc(a.cab[X.venc])}" no passado e não está ok conta como atrasado`:''}.</small>` : ''}
    </div>`;
}
function fisAbasLateral(){
  const box = $('sbFisAbas'), v = fs.tipo ? fisVersao() : null;
  $('sbFisAbasT').parentElement.hidden = !v || v.dados.abas.length<2;
  box.innerHTML = '';
  if(!v || v.dados.abas.length<2) return;
  v.dados.abas.forEach((a,i)=>{ const at = fisAnalisar(a).cont.atr;
    const b=document.createElement('a'); b.href='#'; b.className='sbi'+(a.nome===fs.aba[fs.tipo]?' on':''); b.dataset.aba=i;
    b.innerHTML = `${ICON.table}<span>${esc(a.nome)}</span>${at?`<em class="alerta">${at}</em>`:''}`; box.append(b); });
}

/* ---------- eventos ---------- */
$('fisTabs').onclick = e => { const b=e.target.closest('button'); if(b) location.hash = 'fiscal'+(b.dataset.t?'/'+b.dataset.t:''); };
document.querySelectorAll('#sbFis [data-fis]').forEach(a=>a.addEventListener('click', ()=>fecharLateralMobile()));
$('sbFisAbas').onclick = e => { const b=e.target.closest('[data-aba]'); if(!b) return; e.preventDefault(); fecharLateralMobile(); fisTrocarAba(+b.dataset.aba); };
function fisTrocarAba(i){ const v=fisVersao(); if(!v) return; fs.aba[fs.tipo]=v.dados.abas[i].nome; fs.q=''; fs.emp=''; fs.cls=''; fisDesenharTipo(); }
$('fisView').addEventListener('click', e=>{
  const ab = e.target.closest('[data-aba]'); if(ab) return fisTrocarAba(+ab.dataset.aba);
  const kp = e.target.closest('[data-cls]'); if(kp){ const c=kp.dataset.cls; fs.cls = fs.cls===c ? '' : c; return fisDesenharTipo(); }
  if(e.target.closest('#fisLimpar')){ fs.q=''; fs.emp=''; fs.cls=''; return fisDesenharTipo(); }
  if(e.target.closest('[data-atual]')){ e.preventDefault(); const D=fs.dados[fs.tipo]; fs.verId[fs.tipo]=D.historico[0].id; fs.aba[fs.tipo]=null; return fisDesenharTipo(); }
});
let fisQT = null;
$('fisView').addEventListener('input', e=>{
  if(e.target.id!=='fisQ') return;
  clearTimeout(fisQT); fisQT = setTimeout(()=>{ fs.q = e.target.value; const pos = e.target.selectionStart; fisDesenharTipo(); const n=$('fisQ'); if(n){ n.focus(); try{ n.setSelectionRange(pos,pos); }catch(_){} } }, 220);
});
$('fisView').addEventListener('change', e=>{ if(e.target.id==='fisEmp'){ fs.emp = e.target.value; fisDesenharTipo(); } });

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
    const r = await api('fiscal', { method:'POST', body:{ tipo, arquivo:file.name, resumo:fisResumo(dados), dados } });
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
