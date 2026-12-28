// Geração da planilha a partir do perfil do adaptador: grava os pontos nas colunas descobertas,
// mantém fórmulas e formatação do modelo e recalcula os valores das fórmulas.
import { analisarFormula, avaliar, NaoSuportado } from "./formulas.js";
import { lerPlanilha, analisar, conferirColunas, colNum, colLetra } from "./adaptador.js";

export class ErroGeracao extends Error {}

const MIN_DIA = 1440;
const pad = (n) => String(n).padStart(2, "0");
const minutosDe = (h) => { const [a, b] = String(h).split(":").map(Number); return a * 60 + b; };
const horaOk = (h) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(h || ""));
const BASE = Date.UTC(1899, 11, 30);
const serial = (a, m, d) => (Date.UTC(a, m - 1, d) - BASE) / 86400000;
const escXml = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const curta = (d) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const MESES_SEM = ["janeiro", "fevereiro", "marco", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const sem = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

/**
 * Recalcula todas as fórmulas de um mapa de células ({ v, f }) e devolve os valores novos.
 * Fórmula com função não suportada fica de fora (naoSuportadas: ref -> motivo); quem depende dela também.
 */
export function recalcular(celulas) {
  const valores = new Map(), naoSuportadas = new Map(), arvores = new Map();
  const visitando = new Set();
  const valor = (ref) => {
    const c = celulas.get(ref);
    if (!c) return null;
    if (typeof c.f !== "string") return c.v ?? null;
    if (valores.has(ref)) return valores.get(ref);
    if (naoSuportadas.has(ref)) throw new NaoSuportado(naoSuportadas.get(ref));
    if (visitando.has(ref)) throw new NaoSuportado("referência circular");
    visitando.add(ref);
    try {
      let arv = arvores.get(c.f);
      if (!arv) { arv = analisarFormula(c.f); arvores.set(c.f, arv); }
      // Fórmula que só aponta para célula vazia mostra 0 no Excel.
      const r = avaliar(arv, { valor });
      const v = r === null ? 0 : r;
      valores.set(ref, v);
      return v;
    } catch (e) {
      if (!(e instanceof NaoSuportado)) throw e;
      naoSuportadas.set(ref, e.message);
      throw e;
    } finally { visitando.delete(ref); }
  };
  for (const [ref, c] of celulas) {
    if (typeof c.f !== "string" || valores.has(ref) || naoSuportadas.has(ref)) continue;
    try { valor(ref); } catch (e) { if (!(e instanceof NaoSuportado)) throw e; }
  }
  return { valores, naoSuportadas };
}

// ---------- edição do XML da aba ----------
class Aba {
  constructor(xml, celulas) { this.xml = xml; this.celulas = celulas; }
  _re(ref) { return new RegExp(`<c r="${ref}"([^>]*?)(?:/>|>([\\s\\S]*?)</c>)`); }
  _ler(ref) {
    const m = this.xml.match(this._re(ref));
    return m && { attrs: m[1].replace(/\s*t="\w+"/, ""), corpo: m[2] || "" };
  }
  _gravar(ref, attrs, tipo, corpo) {
    const t = tipo ? ` t="${tipo}"` : "";
    const novo = corpo ? `<c r="${ref}"${attrs}${t}>${corpo}</c>` : `<c r="${ref}"${attrs}${t}/>`;
    this.xml = this.xml.replace(this._re(ref), () => novo);
  }
  existeLinha(lin) { return new RegExp(`<row r="${lin}"[ >]`).test(this.xml); }
  /** Cria uma célula ausente, na ordem certa da linha, com o estilo da célula de cima. */
  _criar(ref) {
    const [, col, lin] = ref.match(/^([A-Z]+)(\d+)$/);
    const acima = this._ler(`${col}${Number(lin) - 1}`);
    const attrs = acima ? acima.attrs : "";
    const linha = this.xml.match(new RegExp(`<row r="${lin}"[^>]*>[\\s\\S]*?</row>|<row r="${lin}"[^>]*/>`));
    if (!linha) throw new ErroGeracao(`A linha ${lin} não existe no modelo da planilha.`);
    const nova = `<c r="${ref}"${attrs}/>`;
    let novaLinha;
    if (linha[0].endsWith("/>")) novaLinha = linha[0].replace(/\/>$/, `>${nova}</row>`);
    else {
      const proxima = [...linha[0].matchAll(/<c r="([A-Z]+)\d+"/g)].find((m) => colNum(m[1]) > colNum(col));
      novaLinha = proxima ? linha[0].slice(0, proxima.index) + nova + linha[0].slice(proxima.index) : linha[0].replace("</row>", nova + "</row>");
    }
    this.xml = this.xml.replace(linha[0], () => novaLinha);
    return { attrs, corpo: "" };
  }
  _modelo(ref) {
    let c = this.celulas.get(ref);
    if (!c) { const m = ref.match(/^([A-Z]+)(\d+)$/); c = { col: m[1], lin: Number(m[2]), c: colNum(m[1]), v: null, f: null }; this.celulas.set(ref, c); }
    return c;
  }
  /** Constante: número, texto (índice compartilhado) ou vazio. */
  valor(ref, v, textos) {
    let c = this._ler(ref);
    if (!c) { if (v === null || v === undefined || v === "") return; c = this._criar(ref); }
    this._soltarCompartilhada(ref);
    const m = this._modelo(ref);
    m.f = null;
    if (v === null || v === undefined || v === "") { this._gravar(ref, c.attrs, null, ""); m.v = null; return; }
    if (typeof v === "number") { this._gravar(ref, c.attrs, null, `<v>${v}</v>`); m.v = v; return; }
    if (!textos.comTabela) {
      this._gravar(ref, c.attrs, "inlineStr", `<is><t xml:space="preserve">${escXml(v)}</t></is>`);
      m.v = String(v);
      return;
    }
    this._gravar(ref, c.attrs, "s", `<v>${textos.indice(String(v))}</v>`);
    m.v = String(v);
  }
  /** Fórmula própria (sem compartilhamento). O valor é gravado depois, no recálculo. */
  formula(ref, f) {
    const c = this._ler(ref) || this._criar(ref);
    this._soltarCompartilhada(ref);
    this._gravar(ref, c.attrs, null, `<f>${escXml(f)}</f><v>0</v>`);
    const m = this._modelo(ref);
    m.f = f; m.v = 0;
  }
  /** Antes de mexer na célula-mestre de uma fórmula compartilhada, as outras células recebem a fórmula por extenso. */
  _soltarCompartilhada(ref) {
    const c = this._ler(ref);
    const m = c && c.corpo.match(/<f[^>]*t="shared"[^>]*ref="[^"]*"[^>]*si="(\d+)"[^>]*>/);
    if (!m) return;
    const si = m[1];
    for (const x of this.xml.matchAll(new RegExp(`<c r="([A-Z]+\\d+)"[^>]*><f[^>]*t="shared"[^>]*si="${si}"[^>]*/>`, "g"))) {
      const outro = x[1], fx = this.celulas.get(outro)?.f;
      if (outro === ref || typeof fx !== "string") continue;
      const o = this._ler(outro);
      const v = (o.corpo.match(/<v[^>]*>[\s\S]*?<\/v>/) || [""])[0];
      const tipo = (x[0].match(/t="(\w+)"/) || [])[1];
      this._gravar(outro, o.attrs, tipo === "shared" ? null : tipo, `<f>${escXml(fx)}</f>${v}`);
    }
  }
  /** Grava o valor calculado de uma célula com fórmula, mantendo a fórmula. */
  calculado(ref, v) {
    const c = this._ler(ref);
    const f = c && (c.corpo.match(/<f[^>]*\/>|<f[^>]*>[\s\S]*?<\/f>/) || [])[0];
    if (!f) return;
    let tipo = null, corpo;
    if (v && typeof v === "object" && v.erro) { tipo = "e"; corpo = escXml(v.erro); }
    else if (typeof v === "string") { tipo = "str"; corpo = escXml(v); }
    else if (typeof v === "boolean") { tipo = "b"; corpo = v ? "1" : "0"; }
    else corpo = String(v ?? 0);
    const abre = tipo === "str" && /^\s|\s$/.test(v) ? '<v xml:space="preserve">' : "<v>";
    this._gravar(ref, c.attrs, tipo, `${f}${abre}${corpo}</v>`);
  }
}

function criarTextos(xmlInicial) {
  let xml = xmlInicial || '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="0" uniqueCount="0"></sst>';
  let novos = 0;
  const lista = [...xml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => [...m[1].replace(/<rPh\b[\s\S]*?<\/rPh>/g, "").matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join("")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&"));
  return {
    comTabela: !!xmlInicial,
    indice(texto) {
      let i = lista.indexOf(texto);
      if (i < 0) { i = lista.push(texto) - 1; xml = xml.replace("</sst>", () => `<si><t xml:space="preserve">${escXml(texto)}</t></si></sst>`); }
      novos++;
      return i;
    },
    xmlFinal: () => xml.replace(/uniqueCount="\d+"/, `uniqueCount="${lista.length}"`).replace(/ count="(\d+)"/, (_, n) => ` count="${Number(n) + novos}"`),
  };
}

// ---------- pontos -> horários da planilha ----------
/** Minutos de pausa de um ponto: o almoço informado ou a pausa fixa de 60 min. */
function pausaDe(r) {
  if (horaOk(r.almocoSaida) && horaOk(r.almocoVolta)) return (minutosDe(r.almocoVolta) - minutosDe(r.almocoSaida) + MIN_DIA) % MIN_DIA;
  return r.jantar ? 60 : 0;
}
/** Os campos do ponto na ordem da tela: NGC (seis campos) ou início, almoço e fim. */
function camposDoPonto(r) {
  if (r.periodos) return r.periodos.flat().map((h) => (horaOk(h) ? h : ""));
  const c = [r.inicio];
  if (horaOk(r.almocoSaida)) c.push(r.almocoSaida, horaOk(r.almocoVolta) ? r.almocoVolta : "");
  c.push(r.fim);
  return c.map((h) => (horaOk(h) ? h : ""));
}
/** Batidas preenchidas em ordem, em minutos a partir da primeira (depois da meia-noite passa de 1440). */
function batidas(campos) {
  const cheias = campos.map((h, i) => ({ i, h })).filter((x) => x.h);
  if (!cheias.length) return [];
  const ini = minutosDe(cheias[0].h);
  return cheias.map((x) => ({ ...x, m: ini + ((minutosDe(x.h) - ini + MIN_DIA) % MIN_DIA) }));
}

/**
 * Valores de horário de uma linha. Um par com coluna de intervalo: início, fim e pausa.
 * Vários pares: cada campo na posição em que foi preenchido no app (o 1º par recebe os 2 primeiros campos...).
 * Devolve { celulas: {col: minutos|null}, minutos (trabalhados), pares: [[colA, colB, viraDia]] }.
 */
function horariosDaLinha(r, perfil) {
  const P = perfil.pares;
  if (P.length === 1) {
    const ini = horaOk(r.inicio) ? r.inicio : (batidas(camposDoPonto(r))[0]?.h || "");
    const b = batidas(camposDoPonto(r));
    const fim = horaOk(r.fim) && !r.periodos ? r.fim : (b.length >= 2 ? b[b.length - (b.length % 2 ? 2 : 1)].h : "");
    let pausa = pausaDe(r);
    if (r.periodos) { // pontos com vários trechos numa planilha de um par: o intervalo é o tempo entre os trechos
      let gap = 0;
      for (let k = 2; k + 1 < b.length; k += 2) gap += b[k].m - b[k - 1].m;
      pausa = gap;
    }
    if (pausa && !perfil.pausa) throw new ErroGeracao(`O dia ${curta(r.data)} tem pausa, mas a planilha não tem coluna de intervalo.`);
    const celulas = { [P[0].entrada]: ini ? minutosDe(ini) : null, [P[0].saida]: fim ? minutosDe(fim) : null };
    if (perfil.pausa) celulas[perfil.pausa] = pausa || null;
    const bruto = ini && fim ? (minutosDe(fim) - minutosDe(ini) + MIN_DIA) % MIN_DIA : 0;
    return { celulas, minutos: Math.max(0, bruto - pausa), simples: true };
  }
  const campos = camposDoPonto(r);
  // Pontos de início/almoço/fim viram campos em sequência; seis campos (NGC) ficam nas posições digitadas.
  const cols = P.flatMap((p) => [p.entrada, p.saida]);
  if (campos.length > cols.length) {
    const cheios = campos.filter(Boolean);
    if (cheios.length > cols.length) throw new ErroGeracao(`O dia ${curta(r.data)} tem mais horários do que as colunas da planilha.`);
    campos.splice(0, campos.length, ...cheios);
  }
  if (!r.periodos && pausaDe(r) && !horaOk(r.almocoSaida)) throw new ErroGeracao(`O dia ${curta(r.data)} tem pausa de 60 min sem os horários. Informe a saída e a volta do intervalo.`);
  const celulas = Object.fromEntries(cols.map((c, k) => [c, campos[k] ? minutosDe(campos[k]) : null]));
  const b = batidas(campos);
  const paresFeitos = [];
  let minutos = 0;
  for (let k = 0; k + 1 < b.length; k += 2) {
    minutos += b[k + 1].m - b[k].m;
    paresFeitos.push([cols[b[k].i], cols[b[k + 1].i], b[k + 1].m >= MIN_DIA && minutosDe(b[k + 1].h) < minutosDe(b[k].h)]);
  }
  return { celulas, minutos, paresFeitos };
}

// ---------- geração ----------
/**
 * Gera a planilha do mês a partir do modelo (arquivo) e dos pontos do cliente.
 * dados = { ano, mes, periodo?, registros, perfil?, listas: { [col]: { padrao, extras: [{codigo, linha}] } }, zerarVazios }
 * Retorna { arquivo, dias, totalHoras, extensao, perfil }.
 */
export async function gerarComPerfil(JSZip, modelo, dados) {
  const { ano, mes } = dados;
  const pl = await lerPlanilha(JSZip, modelo);
  const perfil = dados.perfil || analisar(pl);
  conferirColunas(perfil);
  const prefixo = `${ano}-${pad(mes)}-`;
  const noPeriodo = (d) => !dados.periodo || (d >= dados.periodo.de && d <= dados.periodo.ate);
  const doMes = dados.registros.filter((r) => r.data.startsWith(prefixo) && noPeriodo(r.data));
  if (!doMes.length) throw new ErroGeracao(dados.periodo ? `Não há dias lançados entre ${curta(dados.periodo.de)} e ${curta(dados.periodo.ate)} em ${pad(mes)}/${ano}.` : `Não há dias lançados em ${pad(mes)}/${ano}.`);
  if (doMes.some(r => Number(r.data.slice(8)) > new Date(Date.UTC(ano, mes, 0)).getUTCDate())) throw new ErroGeracao("Há ponto em dia inexistente neste mês.");
  const porDia = Object.fromEntries(doMes.map((r) => [Number(r.data.slice(8, 10)), r]));

  const zip = await JSZip.loadAsync(modelo);
  const ws = new Aba(await zip.file(pl.caminho).async("string"), pl.celulas);
  const textos = criarTextos(zip.file("xl/sharedStrings.xml") ? await zip.file("xl/sharedStrings.xml").async("string") : null);
  const L = perfil.linhaInicial, diasNoMes = new Date(Date.UTC(ano, mes, 0)).getUTCDate();
  const dia1 = serial(ano, mes, 1);

  // ---------- Datas: a planilha inteira acompanha o mês gerado ----------
  const cd = perfil.colData;
  const valorData = (c) => (c && typeof c.f !== "string" && typeof c.v === "number" && c.v > 365 ? c.v : null);
  // Mês do modelo: a 1ª data dos dias (ou a célula do mês) diz de que mês ele é.
  const mesModelo = (() => {
    const v = valorData(pl.celulas.get(`${cd}${L}`)) ?? (typeof pl.celulas.get(`${cd}${L}`)?.v === "number" && pl.celulas.get(`${cd}${L}`).v > 365 ? pl.celulas.get(`${cd}${L}`).v : null)
      ?? (perfil.mes?.ref ? valorData(pl.celulas.get(perfil.mes.ref)) : null);
    if (v === null) return null;
    const d = new Date(BASE + Math.floor(v) * 86400000);
    return { a: d.getUTCFullYear(), m: d.getUTCMonth() + 1 };
  })();
  // Toda data fixa da planilha (fora da coluna dos dias) que cai no mês do modelo vai para o mesmo dia do mês gerado
  // (ex.: célula do mês, "dez.-26" no topo, data de emissão). Datas de outros meses ficam como estão.
  const datasAtualizadas = [];
  if (mesModelo) {
    for (const c of [...pl.celulas.values()]) {
      const v = valorData(c);
      if (v === null || c.fmt !== "data" || (c.col === cd && c.lin >= L && c.lin <= perfil.linhaFinal)) continue;
      const d = new Date(BASE + Math.floor(v) * 86400000);
      if (d.getUTCFullYear() !== mesModelo.a || d.getUTCMonth() + 1 !== mesModelo.m) continue;
      ws.valor(`${c.col}${c.lin}`, serial(ano, mes, Math.min(d.getUTCDate(), diasNoMes)) + (v - Math.floor(v)), textos);
      datasAtualizadas.push(`${c.col}${c.lin}`);
    }
  }
  if (perfil.mes?.tipo === "data" && perfil.mes.ref && !datasAtualizadas.includes(perfil.mes.ref)) ws.valor(perfil.mes.ref, dia1, textos);
  else if (perfil.mes?.tipo === "nome") {
    const atual = String(pl.celulas.get(perfil.mes.ref)?.v || "");
    let nome = MESES[mes - 1];
    nome = atual === atual.toUpperCase() ? nome.toUpperCase() : nome[0].toUpperCase() + nome.slice(1);
    ws.valor(perfil.mes.ref, nome, textos);
    if (perfil.mes.ano) ws.valor(perfil.mes.ano, ano, textos);
  }

  // Coluna dos dias: datas digitadas como texto voltam a ser fórmula (dia 1 = mês; os outros = anterior + 1);
  // datas escritas como número (sem fórmula) recebem as datas do mês gerado.
  const textoNaData = [L, L + 1, L + 2].some((l) => typeof pl.celulas.get(`${cd}${l}`)?.v === "string" && !pl.celulas.get(`${cd}${l}`)?.f);
  const ultimaData = L + diasNoMes - 1;
  if (ultimaData > perfil.linhaFinal) throw new ErroGeracao("O modelo não tem linhas suficientes para este mês.");
  if (textoNaData) {
    if (perfil.mes?.tipo === "data" && perfil.mes.ref !== `${cd}${L}`) ws.formula(`${cd}${L}`, perfil.mes.ref); else ws.valor(`${cd}${L}`, dia1, textos);
    for (let l = L + 1; l <= ultimaData; l++) ws.formula(`${cd}${l}`, `${cd}${l - 1}+1`);
  } else {
    for (let l = L; l <= ultimaData; l++) {
      if (valorData(pl.celulas.get(`${cd}${l}`)) !== null) ws.valor(`${cd}${l}`, dia1 + (l - L), textos);
    }
  }

  // Apenas a cópia exportada perde os dias inexistentes. O modelo fica intacto.
  const datasFinais = ultimaData < perfil.linhaFinal ? recalcular(pl.celulas).valores : null;
  for (let l = ultimaData + 1; l <= perfil.linhaFinal; l++) {
    const ref = `${cd}${l}`;
    const cel = pl.celulas.get(ref);
    if (cel?.f && datasFinais.get(ref) === "") continue;
    if (typeof cel?.v === "string" && cel.v.trim() && !/^\s*\d{1,2}[/. -]/.test(cel.v) && !cel.f)
      throw new ErroGeracao(`Confira a linha ${l}. Há texto no lugar da data.`);
    ws.valor(ref, null, textos);
  }

  // Fórmula de horas "padrão" da linha (a do modelo, deslocada), para linhas em que ela foi apagada.
  const base = perfil.formulaHoras, linBase = L + 1;
  const formulaPadrao = (l) => base && base.replace(/(\$?)([A-Z]{1,3})(\$?)(\d+)(?![\d(])/g, (t, a, c, b, n) => (b ? t : `${a}${c}${Number(n) + l - linBase}`));
  const vezes24 = base && /\*\s*24\s*\)?\s*$/.test(base.replace(/\s/g, "")) ? "*24" : "";

  // Listas: valor do ponto (centro/commessa dos pontos antigos ou listas[col]) ou o padrão do app.
  const valorLista = (r, ls) => {
    const conf = dados.listas?.[ls.col] || {};
    const rot = sem(ls.rotulo);
    let v = r.listas?.[ls.col];
    if (v === undefined && /commessa|comessa/.test(rot)) v = r.commessa;
    if (v === undefined && /centro|projeto/.test(rot)) v = r.centro;
    v = String(v ?? "").trim() || String(conf.padrao ?? "").trim();
    return v || null;
  };
  // Códigos com zeros à esquerda ou mais de 15 dígitos são identificadores de texto.
  const codigoExcel = v => /^(?:0|[1-9]\d{0,14})$/.test(v) ? Number(v) : v;
  const usados = {};
  const padraoFixo = {};
  for (const ls of perfil.listas) {
    const vals = new Set();
    let vazios = 0;
    for (let l = L; l <= perfil.linhaFinal; l++) { const v = pl.celulas.get(`${ls.col}${l}`)?.v; if (v === null || v === undefined || v === "") vazios++; else vals.add(String(v)); }
    padraoFixo[ls.col] = vals.size === 1 && vazios === 0;
  }

  let total = 0;
  const linhasHoras = [];
  for (let l = L; l <= perfil.linhaFinal; l++) {
    const dia = l - L + 1, data = `${prefixo}${pad(dia)}`;
    const existe = dia <= diasNoMes && noPeriodo(data);
    const r = existe ? porDia[dia] : null;
    const colsHora = [...perfil.pares.flatMap((p) => [p.entrada, p.saida]), ...(perfil.pausa ? [perfil.pausa] : [])];
    let h = { celulas: Object.fromEntries(colsHora.map((c) => [c, null])), minutos: 0, paresFeitos: [] };
    if (r) h = horariosDaLinha(r, perfil);
    for (const c of colsHora) {
      let m = h.celulas[c];
      if (m === null && existe && dados.zerarVazios && c !== perfil.pausa) m = 0;
      ws.valor(`${c}${l}`, m === null || m === undefined ? null : m / MIN_DIA, textos);
    }
    if (perfil.virada) ws.valor(`${perfil.virada}${l}`, null, textos);
    if (perfil.observacao) ws.valor(`${perfil.observacao}${l}`, r?.obs ? r.obs : null, textos);
    for (const ls of perfil.listas) {
      // Dia sem ponto: a lista fica em branco, salvo quando o modelo traz o mesmo valor em todos os dias (padrão da planilha).
      if (!r) { if (!padraoFixo[ls.col]) ws.valor(`${ls.col}${l}`, null, textos); continue; }
      const v = valorLista(r, ls);
      if (v === null) continue;
      (usados[ls.col] ||= new Set()).add(v);
      ws.valor(`${ls.col}${l}`, codigoExcel(v), textos);
    }
    total += h.minutos;
    if (perfil.horas) linhasHoras.push({ l, h, r });
  }

  // Itens adicionados no app (centro de custo, commessa): entram num espaço livre da lista da planilha.
  for (const ls of perfil.listas) {
    if (!ls.origem || !usados[ls.col]) continue;
    const { col, l1, l2, descricao } = ls.origem;
    const slots = [];
    for (let l = l1; l <= l2; l++) {
      if (!ws.existeLinha(l)) { if (descricao) break; continue; }
      slots.push({ l, v: String(pl.celulas.get(`${col}${l}`)?.v ?? "").trim() });
    }
    for (const item of usados[ls.col]) {
      if (slots.some((s) => s.v === item) || ls.opcoes.includes(item)) continue;
      const livre = slots.find((s) => s.v === "" || s.v === "--");
      if (!livre) throw new ErroGeracao(`Não há espaço para outro código na lista da coluna ${ls.col}. Amplie a lista no modelo.`);
      ws.valor(`${col}${livre.l}`, codigoExcel(item), textos);
      const extra = (dados.listas?.[ls.col]?.extras || []).find((x) => x.codigo === item);
      if (descricao && extra?.linha) ws.valor(`${descricao}${livre.l}`, extra.linha, textos);
      livre.v = item;
    }
  }

  // Horas do dia: a fórmula do modelo fica se ela der o mesmo resultado dos pontos; senão, vira uma fórmula
  // montada com os pares em ordem (o trecho que passa da meia-noite soma 1 dia).
  if (perfil.horas) {
    const fh = (l) => pl.celulas.get(`${perfil.horas}${l}`)?.f;
    for (const { l } of linhasHoras) if (typeof fh(l) !== "string" && formulaPadrao(l)) ws.formula(`${perfil.horas}${l}`, formulaPadrao(l));
    let { valores } = recalcular(pl.celulas);
    let mudou = false;
    for (const { l, h } of linhasHoras) {
      if (h.simples || !h.paresFeitos) continue;
      const esperado = vezes24 ? h.minutos / 60 : h.minutos / MIN_DIA;
      const obtido = valores.get(`${perfil.horas}${l}`);
      if (typeof obtido === "number" && Math.abs(obtido - esperado) < 1e-7) continue;
      const partes = h.paresFeitos.map(([a, b, vira]) => (vira ? `(${b}${l}-${a}${l}+1)` : `${b}${l}-${a}${l}`));
      const f = partes.length ? partes.join("+") : "0";
      ws.formula(`${perfil.horas}${l}`, vezes24 && partes.length ? `(${f})*24` : f);
      mudou = true;
    }
    if (mudou) valores = recalcular(pl.celulas).valores;
  }

  // Valores calculados de todas as fórmulas. Se alguma não pôde ser calculada, o Excel recalcula ao abrir.
  const { valores, naoSuportadas } = recalcular(pl.celulas);
  for (const [ref, v] of valores) ws.calculado(ref, v);

  // Conferência: com tudo recalculado, as datas dos dias, o mês e o total precisam bater com os pontos.
  // Se algo não bater, a planilha não é entregue (melhor avisar do que mandar errado).
  const problemas = [];
  const valorDe = (ref) => (valores.has(ref) ? valores.get(ref) : pl.celulas.get(ref)?.v ?? null);
  const conferivel = (ref) => {
    if (!naoSuportadas.has(ref)) return true;
    problemas.push(`não foi possível calcular ${ref} (${naoSuportadas.get(ref)})`);
    return false;
  };
  const d1 = valorDe(`${cd}${L}`);
  const modo = typeof d1 === "number" && d1 > 365 ? "data" : typeof d1 === "number" && d1 >= 1 && d1 <= 31 ? "dia" : null;
  if (modo) {
    for (let dia = 1; dia <= diasNoMes && L + dia - 1 <= perfil.linhaFinal; dia++) {
      const ref = `${cd}${L + dia - 1}`;
      const esperado = modo === "data" ? dia1 + dia - 1 : dia;
      const v = valorDe(ref);
      if (conferivel(ref) && !(typeof v === "number" && Math.abs(Math.floor(v) - esperado) < 1e-9)) { problemas.push(`a data do dia ${dia} (célula ${ref}) não ficou em ${pad(dia)}/${pad(mes)}/${ano}`); break; }
    }
  } else problemas.push(`não foi possível conferir as datas dos dias (coluna ${cd})`);
  for (let l = ultimaData + 1; l <= perfil.linhaFinal; l++) {
    const ref = `${cd}${l}`;
    if (conferivel(ref) && ![null, ""].includes(valorDe(ref)))
      problemas.push(`a data em ${ref} deveria estar em branco`);
  }
  if (perfil.mes?.tipo === "data" && perfil.mes.ref && conferivel(perfil.mes.ref)) {
    const v = valorDe(perfil.mes.ref);
    if (!(typeof v === "number" && Math.floor(v) >= dia1 && Math.floor(v) < dia1 + diasNoMes)) problemas.push(`a célula do mês (${perfil.mes.ref}) não ficou em ${pad(mes)}/${ano}`);
  }
  if (perfil.total && conferivel(perfil.total.ref)) {
    const t = valorDe(perfil.total.ref);
    const formato = pl.celulas.get(perfil.total.ref)?.fmt;
    const esperado = formato === "hora" ? total / MIN_DIA : total / 60;
    const ok = typeof t === "number" && Math.abs(t - esperado) < 1e-6;
    if (!ok) problemas.push(`o total do mês (célula ${perfil.total.ref}) deu ${typeof t === "number" ? Math.round(t * 100) / 100 : t}, mas os pontos somam ${Math.round(total / 6) / 10} h`);
  }
  if (problemas.length) throw new ErroGeracao(`A conferência da planilha encontrou diferenças: ${problemas.join("; ")}. Por segurança, a planilha não foi entregue. Tente importar a planilha modelo de novo em Ajustes.`);

  // Nome da aba com mês e ano (ex.: "OUTUBRO 2026") acompanha o mês gerado.
  let wb = await zip.file("xl/workbook.xml").async("string");
  const abaNova = renomearAba(pl.aba, ano, mes);
  if (abaNova !== pl.aba) {
    wb = wb.replace(new RegExp(`(<sheet [^>]*name=")${escXml(pl.aba).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(")`), `$1${escXml(abaNova)}$2`);
    const app = zip.file("docProps/app.xml");
    if (app) zip.file("docProps/app.xml", (await app.async("string")).split(`>${escXml(pl.aba)}<`).join(`>${escXml(abaNova)}<`));
  }
  if (naoSuportadas.size) {
    const atributo = /\s+fullCalcOnLoad\s*=\s*(?:"[^"]*"|'[^']*')/g;
    wb = /<calcPr\b/.test(wb)
      ? wb.replace(/<calcPr\b[^>]*>/, (tag) => tag.replace(atributo, "").replace("<calcPr", '<calcPr fullCalcOnLoad="1"'))
      : wb.replace("</workbook>", '<calcPr fullCalcOnLoad="1"/></workbook>');
  }
  zip.file("xl/workbook.xml", wb);

  // A cadeia de cálculo antiga pode citar células que mudaram: sem ela, o Excel refaz sozinho.
  if (zip.file("xl/calcChain.xml")) {
    zip.remove("xl/calcChain.xml");
    const rels = zip.file("xl/_rels/workbook.xml.rels");
    if (rels) zip.file("xl/_rels/workbook.xml.rels", (await rels.async("string")).replace(/<Relationship[^>]*calcChain[^>]*\/>/g, ""));
    const ct = await zip.file("[Content_Types].xml").async("string");
    zip.file("[Content_Types].xml", ct.replace(/<Override[^>]*calcChain[^>]*\/>/g, ""));
  }

  zip.file(pl.caminho, ws.xml);
  if (textos.comTabela) zip.file("xl/sharedStrings.xml", textos.xmlFinal());
  const ct = await zip.file("[Content_Types].xml").async("string");
  const extensao = /sheet\.macroEnabled\.main\+xml/.test(ct) ? "xlsm" : "xlsx";
  const arquivo = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
  const totalPlanilha = perfil.total ? valores.get(perfil.total.ref) : null;
  return { arquivo, dias: doMes.length, totalHoras: total / 60, totalPlanilha, extensao, perfil, naoCalculadas: naoSuportadas.size };
}

function renomearAba(nome, ano, mes) {
  // Aba "MODELO" (planilha em branco) também recebe o mês, como as abas "OUTUBRO 2026".
  if (/^\s*modelo\s*$/i.test(nome)) return `${MESES[mes - 1].toUpperCase()} ${ano}`;
  const m = nome.match(/^(\s*)([A-Za-zçÇ]+)(\s+)(\d{4})(\s*)$/);
  if (!m || !MESES_SEM.includes(sem(m[2]))) return nome;
  let novo = MESES[mes - 1];
  novo = m[2] === m[2].toUpperCase() ? novo.toUpperCase() : novo[0].toUpperCase() + novo.slice(1);
  return `${m[1]}${novo}${m[3]}${ano}${m[5]}`;
}

/** Nome do arquivo gerado: o do modelo com o mês e o ano trocados (ex.: _10_2026 -> _11_2026, 11-2026 -> 12-2026). */
export function nomeGerado(nomeModelo, ano, mes, extensao) {
  const base = String(nomeModelo || "Planilha").replace(/\.[^.]+$/, "");
  // O nome pode já estar no mesmo mês (novembro sobre novembro): o que vale é ter achado a data, não o texto mudar.
  let achou = false;
  const trocado = base.replace(/(\D|^)(0?[1-9]|1[0-2])([_\-. ])(20\d{2})(?!\d)/, (t, a, m, sep) => { achou = true; return `${a}${pad(mes)}${sep}${ano}`; });
  return `${achou ? trocado : `${base}_${pad(mes)}_${ano}`}.${extensao}`;
}
