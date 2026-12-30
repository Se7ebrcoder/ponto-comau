// Calculador de fórmulas do Excel (o suficiente para planilhas de horas): contas, comparações, textos,
// intervalos e as funções mais usadas. Serve para gravar o valor calculado das fórmulas no arquivo gerado,
// assim a planilha abre com os totais certos até em pré-visualização (que não recalcula).
// Função desconhecida lança NaoSuportado: a célula fica com o valor antigo e o Excel recalcula ao abrir.

export class NaoSuportado extends Error {}
export const erro = (codigo) => ({ erro: codigo });
const ehErro = (v) => v !== null && typeof v === "object" && "erro" in v;

// ---------- leitura da fórmula ----------
function tokens(f) {
  const out = [];
  const re = /\s+|("(?:[^"]|"")*")|(#(?:REF!|NAME\?|VALUE!|DIV\/0!|N\/A|NUM!|NULL!))|((?:'[^']+'|[A-Za-z_][\w.]*)!)?(\$?[A-Z]{1,3}\$?\d+(?::\$?[A-Z]{1,3}\$?\d+)?)(?![\w(])|(\d+(?:\.\d+)?(?:[eE][+-]?\d+)?%?)|([A-Za-z_][\w.]*)\s*\(|(TRUE|FALSE)\b|(<=|>=|<>|[-+*/^&=<>(),;:%])/gy;
  let m;
  while (re.lastIndex < f.length) {
    const ini = re.lastIndex;
    m = re.exec(f);
    if (!m || m.index !== ini) throw new NaoSuportado(`Trecho não entendido: ${f.slice(ini, ini + 12)}`);
    if (m[1]) out.push({ t: "str", v: m[1].slice(1, -1).replace(/""/g, '"') });
    else if (m[2]) out.push({ t: "err", v: m[2] });
    else if (m[4]) { if (m[3]) throw new NaoSuportado("Referência a outra aba"); out.push({ t: "ref", v: m[4].replace(/\$/g, "") }); }
    else if (m[5]) out.push({ t: "num", v: m[5].endsWith("%") ? Number(m[5].slice(0, -1)) / 100 : Number(m[5]) });
    else if (m[6]) out.push({ t: "fn", v: m[6].toUpperCase() });
    else if (m[7]) out.push({ t: "bool", v: m[7] === "TRUE" });
    else if (m[8]) out.push({ t: "op", v: m[8] === ";" ? "," : m[8] });
  }
  return out;
}

const PREC = { "=": 1, "<>": 1, "<": 1, ">": 1, "<=": 1, ">=": 1, "&": 2, "+": 3, "-": 3, "*": 4, "/": 4, "^": 5 };

export function analisarFormula(f) {
  const tk = tokens(String(f).replace(/^=/, ""));
  let i = 0;
  const ver = () => tk[i], prox = () => tk[i++];
  const espera = (v) => { const x = prox(); if (!x || x.v !== v) throw new NaoSuportado(`Esperava ${v}`); };
  function primario() {
    const x = prox();
    if (!x) throw new NaoSuportado("Fórmula incompleta");
    if (x.t === "num" || x.t === "str" || x.t === "bool") return { k: "val", v: x.v };
    if (x.t === "err") return { k: "val", v: erro(x.v) };
    if (x.t === "ref") return x.v.includes(":") ? { k: "faixa", v: x.v } : { k: "ref", v: x.v };
    if (x.t === "op" && x.v === "(") { const e = expr(0); espera(")"); return e; }
    if (x.t === "op" && (x.v === "-" || x.v === "+")) { const e = expr(4.5); return x.v === "-" ? { k: "neg", e } : e; }
    if (x.t === "fn") {
      const args = [];
      if (!(ver()?.t === "op" && ver().v === ")")) {
        for (;;) {
          if (ver()?.t === "op" && (ver().v === "," || ver().v === ")")) args.push({ k: "val", v: null });
          else args.push(expr(0));
          if (ver()?.t === "op" && ver().v === ",") { prox(); continue; }
          break;
        }
      }
      espera(")");
      return { k: "fn", nome: x.v, args };
    }
    throw new NaoSuportado(`Símbolo inesperado: ${x.v}`);
  }
  function expr(min) {
    let esq = primario();
    for (;;) {
      const x = ver();
      if (x?.t === "op" && x.v === "%") { prox(); esq = { k: "op", op: "/", a: esq, b: { k: "val", v: 100 } }; continue; }
      if (!x || x.t !== "op" || !(x.v in PREC) || PREC[x.v] < min) return esq;
      prox();
      esq = { k: "op", op: x.v, a: esq, b: expr(PREC[x.v] + (x.v === "^" ? 0 : 1)) };
    }
  }
  const arvore = expr(0);
  if (i < tk.length) throw new NaoSuportado("Sobrou texto na fórmula");
  return arvore;
}

// ---------- conversões no estilo do Excel ----------
const BASE = Date.UTC(1899, 11, 30);
const serial = (a, m, d) => (Date.UTC(a, m - 1, d) - BASE) / 86400000;
const deSerial = (n) => { const d = new Date(BASE + Math.floor(n) * 86400000); return { a: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), dia: d.getUTCDay() }; };
const MESES = ["janeiro", "fevereiro", "marco", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const sem = (s) => String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

function textoParaData(s) {
  const p = String(s).trim().split(/[\/\-. ]+/);
  if (p.length !== 3) return null;
  const d = Number(p[0]), a = Number(p[2]);
  let m = Number(p[1]);
  if (!Number.isFinite(m)) { const i = MESES.findIndex((x) => x.startsWith(sem(p[1]).slice(0, 3))); m = i + 1; }
  if (!d || !m || !a) return null;
  return serial(a < 100 ? 2000 + a : a, m, d);
}
function num(v) {
  if (ehErro(v)) throw v;
  // Célula vazia vale 0; texto vazio (resultado de fórmula, ex.: "") numa conta dá #VALUE!, como no Excel.
  if (v === null || v === undefined) return 0;
  if (v === "") throw erro("#VALUE!");
  if (typeof v === "boolean") return v ? 1 : 0;
  if (typeof v === "number") return v;
  const n = Number(String(v).replace(",", "."));
  if (Number.isFinite(n)) return n;
  const d = textoParaData(v);
  if (d !== null) return d;
  throw erro("#VALUE!");
}
function txt(v) {
  if (ehErro(v)) throw v;
  if (v === null || v === undefined) return "";
  if (typeof v === "boolean") return v ? "VERDADEIRO" : "FALSO";
  if (typeof v === "number") return String(Math.round(v * 1e10) / 1e10);
  return String(v);
}
function bool(v) {
  if (ehErro(v)) throw v;
  if (typeof v === "string") { if (/^true$/i.test(v)) return true; if (/^false$/i.test(v)) return false; throw erro("#VALUE!"); }
  return !!num(v);
}
function comparar(a, b) {
  // Excel: números < textos < booleanos; textos sem diferenciar maiúsculas; vazio vale 0 ou "".
  const tipo = (v) => (typeof v === "boolean" ? 2 : typeof v === "string" ? 1 : 0);
  if (a === null || a === undefined) a = typeof b === "string" ? "" : 0;
  if (b === null || b === undefined) b = typeof a === "string" ? "" : 0;
  if (tipo(a) !== tipo(b)) return tipo(a) - tipo(b);
  if (typeof a === "string") { const x = a.toLowerCase(), y = b.toLowerCase(); return x < y ? -1 : x > y ? 1 : 0; }
  return Math.abs(a - b) < 1e-12 ? 0 : a < b ? -1 : 1;
}
function criterio(c) {
  // Critério de SOMASE/CONT.SE: ">0", "<>x", "CANTEIRO", "ab*", ou o valor de uma célula.
  // Critério número: só casa com número (célula vazia não conta como 0).
  if (typeof c === "number" || typeof c === "boolean") return (v) => typeof v === typeof c && comparar(v, c) === 0;
  const m = String(c ?? "").match(/^(<=|>=|<>|<|>|=)?([\s\S]*)$/);
  const op = m[1] || "=", alvo = m[2];
  const n = alvo !== "" && Number.isFinite(Number(alvo)) ? Number(alvo) : null;
  if (n !== null) {
    return (v) => {
      if (typeof v !== "number") return op === "<>";
      const r = comparar(v, n);
      return { "=": r === 0, "<>": r !== 0, "<": r < 0, ">": r > 0, "<=": r <= 0, ">=": r >= 0 }[op];
    };
  }
  if (op === "=" || op === "<>") {
    const re = new RegExp(`^${alvo.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`, "i");
    const casa = (v) => (alvo === "" ? v === null || v === "" : typeof v === "string" && re.test(v));
    return op === "=" ? casa : (v) => !casa(v);
  }
  return (v) => typeof v === "string" && { "<": comparar(v, alvo) < 0, ">": comparar(v, alvo) > 0, "<=": comparar(v, alvo) <= 0, ">=": comparar(v, alvo) >= 0 }[op];
}

// ---------- avaliação ----------
const colNum = (c) => [...c].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
const colLetra = (n) => { let s = ""; while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); } return s; };
const refParts = (r) => { const m = r.match(/^([A-Z]+)(\d+)$/); return { c: colNum(m[1]), l: Number(m[2]) }; };

/** Avalia uma árvore de fórmula. ctx.valor(ref) devolve o valor (já calculado) de uma célula. */
export function avaliar(arv, ctx) {
  try { return calc(arv, ctx); } catch (e) { if (ehErro(e)) return e; throw e; }
}

function faixa(ref, ctx) {
  const [a, b] = ref.split(":"), pa = refParts(a), pb = refParts(b);
  const tamanho = (Math.abs(pa.l - pb.l) + 1) * (Math.abs(pa.c - pb.c) + 1);
  if (Math.max(pa.l, pb.l) > 1048576 || Math.max(pa.c, pb.c) > 16384 || tamanho > 100000)
    throw new NaoSuportado("intervalo de cálculo muito grande");
  const linhas = [];
  for (let l = Math.min(pa.l, pb.l); l <= Math.max(pa.l, pb.l); l++) {
    const lin = [];
    for (let c = Math.min(pa.c, pb.c); c <= Math.max(pa.c, pb.c); c++) lin.push(ctx.valor(`${colLetra(c)}${l}`));
    linhas.push(lin);
  }
  return { faixa: linhas, ini: { c: Math.min(pa.c, pb.c), l: Math.min(pa.l, pb.l) } };
}
const valores = (x) => (x && x.faixa ? x.faixa.flat() : [x]);

function calc(n, ctx) {
  switch (n.k) {
    case "val": return n.v;
    case "ref": { const v = ctx.valor(n.v); return v === undefined ? null : v; }
    case "faixa": return faixa(n.v, ctx);
    case "neg": return -num(escalar(calc(n.e, ctx)));
    case "op": {
      const a = escalar(calc(n.a, ctx)), b = escalar(calc(n.b, ctx));
      if (ehErro(a)) return a;
      if (ehErro(b)) return b;
      switch (n.op) {
        case "+": return num(a) + num(b);
        case "-": return num(a) - num(b);
        case "*": return num(a) * num(b);
        case "/": { const d = num(b); if (d === 0) return erro("#DIV/0!"); return num(a) / d; }
        case "^": return num(a) ** num(b);
        case "&": return txt(a) + txt(b);
        case "=": return comparar(a, b) === 0;
        case "<>": return comparar(a, b) !== 0;
        case "<": return comparar(a, b) < 0;
        case ">": return comparar(a, b) > 0;
        case "<=": return comparar(a, b) <= 0;
        case ">=": return comparar(a, b) >= 0;
      }
    }
    // eslint-disable-next-line no-fallthrough
    case "fn": return funcao(n.nome, n.args, ctx);
  }
  throw new NaoSuportado("Nó desconhecido");
}
const escalar = (v) => (v && v.faixa ? (v.faixa[0]?.[0] ?? null) : v);

function funcao(nome, args, ctx) {
  const a = (i) => escalar(calc(args[i], ctx));
  const todos = () => args.flatMap((x) => { const v = calc(x, ctx); return v && v.faixa ? v.faixa.flat().map((y) => ({ y, daFaixa: true })) : [{ y: v, daFaixa: false }]; });
  const numeros = () => todos().filter(({ y, daFaixa }) => {
    if (ehErro(y)) throw y;
    return daFaixa ? typeof y === "number" : y !== null;
  }).map(({ y }) => num(y));
  if (nome.startsWith("_XLUDF.") || nome.startsWith("_XLFN._XLUDF")) return erro("#NAME?");
  switch (nome.replace(/^_XLFN\./, "")) {
    case "SUM": return numeros().reduce((s, x) => s + x, 0);
    case "MIN": { const v = numeros(); return v.length ? Math.min(...v) : 0; }
    case "MAX": { const v = numeros(); return v.length ? Math.max(...v) : 0; }
    case "AVERAGE": { const v = numeros(); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : erro("#DIV/0!"); }
    case "COUNT": return numeros().length;
    case "COUNTA": return todos().filter(({ y }) => y !== null && y !== "").length;
    case "SUMIF": case "COUNTIF": {
      const fx = calc(args[0], ctx), crit = criterio(a(1));
      const linhas = fx.faixa || [[fx]];
      let soma = 0, cont = 0;
      // A faixa da soma tem o tamanho da faixa do critério, a partir do canto dela (como no Excel).
      const fs = nome === "SUMIF" && args[2] ? calc(args[2], ctx) : null;
      linhas.forEach((lin, i) => lin.forEach((v, j) => {
        if (!crit(v)) return;
        cont++;
        if (nome === "SUMIF") {
          const sv = fs ? (fs.faixa ? ctx.valor(`${colLetra(fs.ini.c + j)}${fs.ini.l + i}`) : fs) : v;
          if (typeof sv === "number") soma += sv;
        }
      }));
      return nome === "SUMIF" ? soma : cont;
    }
    case "IF": { const c = a(0); if (ehErro(c)) return c; return bool(c) ? (args[1] ? a(1) : true) : (args[2] ? a(2) : false); }
    case "IFERROR": { const v = a(0); return ehErro(v) ? a(1) : v; }
    case "ISBLANK": return a(0) === null;
    case "ISNUMBER": return typeof a(0) === "number";
    case "ISERROR": return ehErro(a(0));
    case "AND": return todos().every(({ y }) => bool(y));
    case "OR": return todos().some(({ y }) => bool(y));
    case "NOT": return !bool(a(0));
    case "ROUND": { const f = 10 ** num(a(1)); return Math.round(num(a(0)) * f) / f; }
    case "ROUNDUP": { const f = 10 ** num(a(1)); return Math.ceil(num(a(0)) * f) / f; }
    case "ROUNDDOWN": { const f = 10 ** num(a(1)); return Math.trunc(num(a(0)) * f) / f; }
    case "INT": return Math.floor(num(a(0)));
    case "ABS": return Math.abs(num(a(0)));
    case "MOD": { const x = num(a(0)), y = num(a(1)); if (y === 0) return erro("#DIV/0!"); return x - y * Math.floor(x / y); }
    case "CONCATENATE": case "CONCAT": return todos().map(({ y }) => txt(y)).join("");
    case "LEN": return txt(a(0)).length;
    case "UPPER": return txt(a(0)).toUpperCase();
    case "LOWER": return txt(a(0)).toLowerCase();
    case "TRIM": return txt(a(0)).trim().replace(/\s+/g, " ");
    case "DATE": { const y = num(a(0)), m = num(a(1)), d = num(a(2)); return (Date.UTC(y, m - 1, d) - BASE) / 86400000; }
    case "DAY": return deSerial(num(a(0))).d;
    case "MONTH": return deSerial(num(a(0))).m;
    case "YEAR": return deSerial(num(a(0))).a;
    case "EOMONTH": { const s = deSerial(num(a(0))); return (Date.UTC(s.a, s.m + num(a(1)), 0) - BASE) / 86400000; }
    case "WEEKDAY": {
      const dia = deSerial(num(a(0))).dia, tipo = args[1] ? num(a(1)) : 1;
      return tipo === 2 ? (dia + 6) % 7 + 1 : tipo === 3 ? (dia + 6) % 7 : dia + 1;
    }
    case "HOUR": return Math.floor((num(a(0)) % 1) * 24 + 1e-9);
    case "MINUTE": return Math.floor(((num(a(0)) % 1) * 1440 + 1e-6) % 60);
    case "TIME": return (num(a(0)) * 60 + num(a(1)) + num(a(2)) / 60) / 1440;
    case "VLOOKUP": {
      const chave = a(0), fx = calc(args[1], ctx), col = num(a(2)), exato = args[3] ? !bool(a(3)) : false;
      const linhas = fx.faixa || [[fx]];
      if (exato) {
        const achou = linhas.find((l) => comparar(l[0], chave) === 0);
        return achou ? (achou[col - 1] ?? null) : erro("#N/A");
      }
      let ult = null;
      for (const l of linhas) { if (comparar(l[0], chave) <= 0) ult = l; else break; }
      return ult ? (ult[col - 1] ?? null) : erro("#N/A");
    }
    case "CHOOSE": { const i = Math.trunc(num(a(0))); if (i < 1 || i >= args.length) return erro("#VALUE!"); return a(i); }
    case "TEXT": throw new NaoSuportado("TEXT");
    default: throw new NaoSuportado(`Função ${nome}`);
  }
}
