// Gera as regras do modo escuro dentro de public/styles.css.
// Uso: node scripts/tema-escuro.mjs   (rode de novo sempre que mudar cores no styles.css)
//
// Para cada regra com cor fixa (#fff, rgba(…) etc.), escreve logo depois dela uma cópia só com as
// cores convertidas, marcada com /*escuro*/ e com o seletor dentro de :where(:root[data-theme="dark"]).
// O :where não soma especificidade e a cópia fica na mesma posição da original, então a ordem do
// cascateamento continua a mesma do tema claro. As variáveis (--ink, --bg, --lg-*) e os ajustes finos
// ficam escritos à mão no fim do arquivo, no bloco "MODO ESCURO".
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ARQ = fileURLToPath(new URL('../public/styles.css', import.meta.url));
const PREFIXO = ':where(:root[data-theme="dark"])';
const MARCA = '/*escuro*/';

// ---------- cores ----------
function lerCor(t) {
  t = t.trim().toLowerCase();
  if (t === 'white') return [255, 255, 255, 1];
  if (t === 'black') return [0, 0, 0, 1];
  let m = t.match(/^#([0-9a-f]{3,8})$/);
  if (m) {
    let h = m[1];
    if (h.length === 3 || h.length === 4) h = h.split('').map(c => c + c).join('');
    if (h.length !== 6 && h.length !== 8) return null;
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1];
  }
  m = t.match(/^rgba?\(([^)]+)\)$/);
  if (m) {
    const p = m[1].split(/[\s,\/]+/).filter(Boolean);
    if (p.length < 3) return null;
    const n = x => x.endsWith('%') ? parseFloat(x) * 2.55 : parseFloat(x);
    const a = p.length > 3 ? (p[3].endsWith('%') ? parseFloat(p[3]) / 100 : parseFloat(p[3])) : 1;
    return [n(p[0]), n(p[1]), n(p[2]), a];
  }
  return null;
}
function paraHsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min, s = l > .5 ? d / (2 - max - min) : d / (max + min);
  let h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}
function deHsl(h, s, l) {
  h = ((h % 360) + 360) % 360 / 360; s = Math.max(0, Math.min(1, s)); l = Math.max(0, Math.min(1, l));
  if (!s) { const v = Math.round(l * 255); return [v, v, v]; }
  const q = l < .5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  const f = t => { t = (t + 1) % 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < .5 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; };
  return [Math.round(f(h + 1 / 3) * 255), Math.round(f(h) * 255), Math.round(f(h - 1 / 3) * 255)];
}
const escrever = ([r, g, b], a) => a >= .999
  ? '#' + [r, g, b].map(x => Math.round(x).toString(16).padStart(2, '0')).join('')
  : `rgba(${Math.round(r)},${Math.round(g)},${Math.round(b)},${+a.toFixed(3)})`;

// cada tipo de propriedade converte de um jeito
const CONV = {
  fundo(c) {
    const [h, s, l] = paraHsl(c), a = c[3];
    if (a < .999 && l >= .85) return escrever([38, 36, 44], a);                 // vidro branco → vidro escuro
    if (l >= .8) return escrever(deHsl(h, s * .55, .11 + (1 - l) * .9), a);      // fundos claros → escuros
    if (l < .2 && a >= .9 && s < .3) return escrever(deHsl(h, s, .26), a);       // fundo preto (aviso) → cinza
    return null;
  },
  texto(c) {
    const [h, s, l] = paraHsl(c), a = c[3];
    if (l < .6) return escrever(deHsl(h, s * .95, Math.min(.93, .95 - l * .55)), a); // texto escuro → claro
    return null;
  },
  borda(c) {
    const [h, s, l] = paraHsl(c), a = c[3];
    if (l < .2 && a < .999) return escrever([255, 255, 255], Math.min(a * 1.5, .28));
    if (l > .75) return escrever(deHsl(h, s * .4, .2 + (1 - l) * .6), a);
    if (l < .3) return CONV.texto(c);
    return null;
  },
  sombra(c) {
    const [, s, l] = paraHsl(c), a = c[3];
    if (l > .85 && a < .999) return escrever([255, 255, 255], a * .12);          // brilho do vidro, bem discreto
    if (l > .85) return escrever([255, 255, 255], .1);
    if (l < .45 && a < .999) return escrever([0, 0, 0], Math.min(a * 2, .7));   // sombras ficam pretas
    return null;
  },
};
function tipo(prop) {
  if (prop.startsWith('--')) return null;
  if (/^background(-color|-image)?$/.test(prop)) return 'fundo';
  if (/^(color|caret-color|-webkit-text-fill-color|fill|stroke)$/.test(prop)) return 'texto';
  if (/^(border|outline|text-decoration|column-rule)/.test(prop)) return 'borda';
  if (/^(box-shadow|text-shadow)$/.test(prop)) return 'sombra';
  return null;
}
const RE_COR = /#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)|\b(white|black)\b/g;
function converter(prop, valor) {
  const t = tipo(prop); if (!t) return null;
  let mudou = false;
  const novo = valor.replace(RE_COR, m => { const c = lerCor(m); if (!c) return m; const r = CONV[t](c); if (r == null) return m; mudou = true; return r; });
  return mudou ? novo : null;
}

// ---------- leitura do CSS (só o necessário: regras, @media/@supports e @keyframes) ----------
function decls(txt) {
  const out = []; let d = 0, ini = 0;
  for (let i = 0; i <= txt.length; i++) {
    const ch = txt[i];
    if (ch === '(') d++; else if (ch === ')') d--;
    else if ((ch === ';' && !d) || i === txt.length) { const s = txt.slice(ini, i).trim(); if (s) out.push(s); ini = i + 1; }
  }
  return out;
}
function gerar(css) {
  css = css.replace(/\n?\/\*escuro\*\/[^{}]*\{[^{}]*\}/g, '');     // tira o que foi gerado antes
  const ins = []; const pilha = [];
  let i = 0;
  while (i < css.length) {
    if (css.startsWith('/*', i)) { const f = css.indexOf('*/', i + 2); i = f < 0 ? css.length : f + 2; continue; }
    const ch = css[i];
    if (ch === '}') { pilha.pop(); i++; continue; }
    if (/\s/.test(ch)) { i++; continue; }
    // lê o prelúdio até { ; ou }
    let j = i, d = 0;
    while (j < css.length) {
      if (css.startsWith('/*', j)) { const f = css.indexOf('*/', j + 2); j = f < 0 ? css.length : f + 2; continue; }
      const c = css[j]; if (c === '(') d++; else if (c === ')') d--;
      else if (!d && (c === '{' || c === ';' || c === '}')) break;
      j++;
    }
    const pre = css.slice(i, j).replace(/\/\*[\s\S]*?\*\//g, '').trim();
    if (css[j] !== '{') { i = j + (css[j] === ';' ? 1 : 0); continue; }
    if (pre.startsWith('@')) {
      if (/^@(-webkit-)?keyframes|^@font-face|^@page/.test(pre)) {      // pula o bloco inteiro
        let k = j + 1, n = 1; while (k < css.length && n) { if (css[k] === '{') n++; else if (css[k] === '}') n--; k++; }
        i = k; continue;
      }
      pilha.push(pre); i = j + 1; continue;
    }
    const fim = css.indexOf('}', j + 1);
    const corpo = css.slice(j + 1, fim);
    if (!pilha.some(p => /print|data-theme/.test(p)) && !/data-theme/.test(pre)) {
      const novas = [];
      for (const dcl of decls(corpo.replace(/\/\*[\s\S]*?\*\//g, ''))) {
        const k = dcl.indexOf(':'); if (k < 0) continue;
        const prop = dcl.slice(0, k).trim().toLowerCase(), val = dcl.slice(k + 1).trim();
        const nv = converter(prop, val); if (nv) novas.push(`${prop}:${nv}`);
      }
      if (novas.length) {
        const sel = pre.split(',').map(s => s.trim()).filter(Boolean).map(s =>
          /^(html|:root)\b/.test(s) ? s.replace(/^(html|:root)/, '$1[data-theme="dark"]') : `${PREFIXO} ${s}`).join(',');
        ins.push([fim + 1, `\n${MARCA}${sel}{${novas.join(';')}}`]);
      }
    }
    i = fim + 1;
  }
  for (const [pos, txt] of ins.reverse()) css = css.slice(0, pos) + txt + css.slice(pos);
  return { css, n: ins.length };
}

const { css, n } = gerar(readFileSync(ARQ, 'utf8'));
writeFileSync(ARQ, css);
console.log(`${n} regras do modo escuro geradas em public/styles.css`);
