// Setor fiscal (só o consultor): planilhas de parcelamentos, fechamento fiscal e obrigações acessórias.
// A planilha é lida no navegador; aqui fica só o conteúdo das abas (JSON), com histórico por tipo.
// GET                 resumo da versão atual de cada tipo
// GET ?tipo=X         versão atual do tipo (com os dados) + histórico
// GET ?id=Y           uma versão específica (com os dados)
// POST {tipo, arquivo, resumo, dados}   envia uma versão nova (vira a atual)
// DELETE ?id=Y        apaga uma versão
import { rota, db, exigirAdmin, corpo, novoId, texto, ID_OK, HttpError } from './_lib.js';

const TIPOS = ['parcelamento', 'fechamento', 'obrigacoes'];
const MANTER = 20; // versões guardadas por tipo

const resumoDe = r => r ? { id: r.id, tipo: r.tipo, arquivo: r.arquivo, enviadoEm: r.enviado_em, resumo: r.resumo } : null;

function validarDados(d) {
  if (!d || !Array.isArray(d.abas) || !d.abas.length || d.abas.length > 40) throw new HttpError(400, 'Planilha sem abas com dados.');
  for (const a of d.abas) {
    if (!a || typeof a.nome !== 'string' || !Array.isArray(a.cab) || !Array.isArray(a.linhas)) throw new HttpError(400, 'Formato de planilha inválido.');
    if (a.cab.length > 120 || a.linhas.length > 6000) throw new HttpError(400, `A aba "${a.nome}" é grande demais.`);
  }
}

export default rota(async (req, res) => {
  exigirAdmin(req);
  const sql = await db();
  const { tipo, id } = req.query;

  if (req.method === 'GET') {
    if (id) {
      if (!ID_OK.test(id)) throw new HttpError(400, 'Versão inválida.');
      const [r] = await sql`select * from fiscal_planilhas where id = ${id}`;
      if (!r) throw new HttpError(404, 'Versão não encontrada.');
      return res.json({ ...resumoDe(r), dados: r.dados });
    }
    if (tipo) {
      if (!TIPOS.includes(tipo)) throw new HttpError(400, 'Tipo inválido.');
      const hist = await sql`select id, tipo, arquivo, enviado_em, resumo from fiscal_planilhas where tipo = ${tipo} order by enviado_em desc limit ${MANTER}`;
      let atual = null;
      if (hist.length) { const [r] = await sql`select dados from fiscal_planilhas where id = ${hist[0].id}`; atual = { ...resumoDe(hist[0]), dados: r.dados }; }
      return res.json({ tipo, atual, historico: hist.map(resumoDe) });
    }
    const rs = await sql`select distinct on (tipo) id, tipo, arquivo, enviado_em, resumo from fiscal_planilhas order by tipo, enviado_em desc`;
    return res.json(Object.fromEntries(TIPOS.map(t => [t, resumoDe(rs.find(r => r.tipo === t))])));
  }

  if (req.method === 'POST') {
    const b = corpo(req);
    if (!TIPOS.includes(b.tipo)) throw new HttpError(400, 'Tipo inválido.');
    validarDados(b.dados);
    const r = { id: novoId(), tipo: b.tipo, arquivo: texto(b.arquivo, 160) || 'planilha', resumo: b.resumo && typeof b.resumo === 'object' ? b.resumo : {} };
    const [novo] = await sql`insert into fiscal_planilhas (id, tipo, arquivo, resumo, dados)
                             values (${r.id}, ${r.tipo}, ${r.arquivo}, ${sql.json(r.resumo)}, ${sql.json(b.dados)})
                             returning id, tipo, arquivo, enviado_em, resumo`;
    await sql`delete from fiscal_planilhas where tipo = ${r.tipo} and id not in (
                select id from fiscal_planilhas where tipo = ${r.tipo} order by enviado_em desc limit ${MANTER})`;
    return res.json(resumoDe(novo));
  }

  if (req.method === 'DELETE') {
    if (!ID_OK.test(id || '')) throw new HttpError(400, 'Versão inválida.');
    await sql`delete from fiscal_planilhas where id = ${id}`;
    return res.json({ ok: true });
  }
  throw new HttpError(405, 'Método não permitido.');
});
