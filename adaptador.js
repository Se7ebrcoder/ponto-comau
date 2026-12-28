// Adaptador de planilhas: analisa uma planilha de horas qualquer (.xlsx/.xlsm) e descobre onde ficam
// os dias, os horários de entrada e saída, o intervalo, as listas (centro de custo, commessa...), a observação,
// o mês, o nome do funcionário e o total. O resultado é um "perfil" que a tela de ponto e a geração usam.
// Funciona no navegador e no Node (recebe o JSZip de fora).

const desXml = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
const sem = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
export const colNum = (c) => [...c].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
export const colLetra = (n) => { let s = ""; while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); } return s; };
const partes = (ref) => { const m = ref.match(/^\$?([A-Z]+)\$?(\d+)$/); return m && { col: m[1], lin: Number(m[2]) }; };

export class ErroAdaptador extends Error {}
// Sobe a cada melhoria do detector: o app relê as planilhas já importadas (mantendo as correções do usuário).
export const VERSAO_ADAPTADOR = 4;

// ---------- leitura da planilha ----------
const FMT_HORA = new Set([18, 19, 20, 21, 45, 46, 47]);
const FMT_DATA = new Set([14, 15, 16, 17, 22]);

// Orçamento por modelo para celulares. Conferir os bytes emitidos pelo
// descompactador, inclusive em partes que serão apenas copiadas na saída.
const MB = 1024 * 1024;
export const MAX_MODELO = 4 * MB;
export function conferirTamanho(bytes) {
  if (!Number.isSafeInteger(bytes) || bytes > MAX_MODELO)
    throw new ErroAdaptador("Escolha uma planilha de até 4 MB.");
}
async function conferirPacote(zip) {
  const partes = Object.values(zip.files);
  if (partes.length > 512) throw new ErroAdaptador("A planilha contém mais de 512 partes.");
  let total = 0;
  for (const parte of partes) {
    if (parte.dir) continue;
    await new Promise((resolve, reject) => {
      let bytes = 0;
      const fluxo = parte.internalStream("uint8array");
      fluxo.on("data", bloco => {
        bytes += bloco.length;
        total += bloco.length;
        if (bytes > 8 * MB || total > 24 * MB) {
          fluxo.pause();
          reject(new ErroAdaptador("Planilha muito grande após descompactar. Use até 8 MB por parte e 24 MB no total."));
        }
      }).on("error", reject).on("end", resolve).resume();
    });
  }
}

export function conferirColunas(perfil) {
  const usadas = new Map();
  function reservar(col, nome) {
    if (!col || !/^[A-Z]{1,3}$/.test(col) || colNum(col) > 16384)
      throw new ErroAdaptador(`Escolha uma coluna válida para ${nome}.`);
    if (usadas.has(col)) throw new ErroAdaptador(`A coluna ${col} foi usada em ${usadas.get(col)} e ${nome}. Escolha colunas diferentes.`);
    usadas.set(col, nome);
  }
  reservar(perfil.colData, "data");
  for (const [i, par] of perfil.pares.entries()) {
    reservar(par.entrada, "entrada " + (i + 1));
    reservar(par.saida, "saída " + (i + 1));
  }
  for (const [col, campo] of [[perfil.pausa, "intervalo"], [perfil.virada, "virada"], [perfil.horas, "horas"], [perfil.observacao, "observação"]])
    if (col) reservar(col, campo);
  for (const ls of perfil.listas) reservar(ls.col, "lista");
}

/** Lê a primeira aba visível: células (valor, tipo, fórmula resolvida, formato), mesclagens e validações. */
export async function lerPlanilha(JSZip, arquivo) {
  conferirTamanho(arquivo.byteLength ?? arquivo.size ?? arquivo.length);
  let zip;
  try { zip = await JSZip.loadAsync(arquivo); } catch { throw new ErroAdaptador("O arquivo não é uma planilha do Excel (.xlsx ou .xlsm)."); }
  await conferirPacote(zip);
  const ler = async (p) => (zip.file(p) ? zip.file(p).async("string") : null);
  const wb = await ler("xl/workbook.xml");
  if (!wb) throw new ErroAdaptador("O arquivo não é uma planilha do Excel (.xlsx ou .xlsm).");
  const rels = (await ler("xl/_rels/workbook.xml.rels")) || "";
  const abas = [...wb.matchAll(/<sheet\b([^>]*)\/>/g)].map((m) => ({
    nome: desXml((m[1].match(/name="([^"]*)"/) || [])[1] || ""),
    oculta: /state="(hidden|veryHidden)"/.test(m[1]),
    rid: (m[1].match(/r:id="([^"]*)"/) || [])[1],
  }));
  const aba = abas.find((a) => !a.oculta) || abas[0];
  if (!aba) throw new ErroAdaptador("A planilha não tem abas.");
  const alvo = (rels.match(new RegExp(`<Relationship[^>]*Id="${aba.rid}"[^>]*>`)) || [""])[0].match(/Target="([^"]*)"/)?.[1]
    || (rels.match(new RegExp(`<Relationship[^>]*Target="([^"]*)"[^>]*Id="${aba.rid}"`)) || [])[1];
  const caminho = alvo ? (alvo.startsWith("/") ? alvo.slice(1) : `xl/${alvo.replace(/^\.\//, "")}`) : "xl/worksheets/sheet1.xml";
  const xml = await ler(caminho);
  if (!xml) throw new ErroAdaptador("Não foi possível ler a aba da planilha.");

  const sstXml = (await ler("xl/sharedStrings.xml")) || "";
  const sst = [...sstXml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) =>
    desXml([...m[1].replace(/<rPh\b[\s\S]*?<\/rPh>/g, "").matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join("")));

  // Formatos: hora, data ou outro, pelo estilo da célula.
  const estilos = (await ler("xl/styles.xml")) || "";
  const fmts = Object.fromEntries([...estilos.matchAll(/<numFmt numFmtId="(\d+)" formatCode="([^"]*)"/g)].map((m) => [m[1], desXml(m[2])]));
  const xfs = [...((estilos.match(/<cellXfs[^>]*>([\s\S]*?)<\/cellXfs>/) || [])[1] || "").matchAll(/<xf\b[^>]*>/g)]
    .map((m) => Number((m[0].match(/numFmtId="(\d+)"/) || [])[1] || 0));
  const tipoFmt = (s) => {
    const id = xfs[s] ?? 0;
    if (FMT_HORA.has(id)) return "hora";
    if (FMT_DATA.has(id)) return "data";
    if (/\[h{1,2}\]/i.test(fmts[id] || "")) return "hora";
    const cod = sem(fmts[id] || "").replace(/"[^"]*"|\[[^\]]*\]|\\./g, "");
    if (/h/.test(cod) && /m/.test(cod) && !/[dy]/.test(cod)) return "hora";
    if (/[dy]/.test(cod)) return "data";
    return "";
  };

  const celulas = new Map();
  const mestres = {};
  for (const m of xml.matchAll(/<c r="([A-Z]+)(\d+)"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
    const [, col, linTxt, attrs, corpo = ""] = m;
    const lin = Number(linTxt), t = (attrs.match(/t="(\w+)"/) || [])[1], s = Number((attrs.match(/s="(\d+)"/) || [])[1] || 0);
    if (lin > 1048576 || colNum(col) > 16384 || celulas.size >= 50000)
      throw new ErroAdaptador("Modelo muito extenso. Confira os endereços e use até 50 mil células na aba de horas.");
    const fm = corpo.match(/<f([^>]*)\/>|<f([^>]*)>([\s\S]*?)<\/f>/);
    let f = null;
    if (fm) {
      const fa = fm[1] ?? fm[2] ?? "", si = (fa.match(/si="(\d+)"/) || [])[1];
      if (fm[3] !== undefined && fm[3] !== "") { f = desXml(fm[3]); if (si !== undefined) mestres[si] = { col, lin, f }; }
      else if (si !== undefined) f = { si };
    }
    const vt = (corpo.match(/<v[^>]*>([\s\S]*?)<\/v>/) || [])[1] ?? (corpo.match(/<is>[\s\S]*?<t[^>]*>([\s\S]*?)<\/t>/) || [])[1];
    let v = null;
    if (vt !== undefined) v = t === "s" ? sst[Number(vt)] : t === "str" || t === "inlineStr" || t === "e" ? desXml(vt) : t === "b" ? vt === "1" : Number(vt);
    celulas.set(`${col}${lin}`, { col, lin, c: colNum(col), v, t, f, fmt: tipoFmt(s) });
  }
  // Fórmulas compartilhadas: a da célula-mestre, com as referências relativas deslocadas.
  for (const cel of celulas.values()) {
    if (!cel.f || typeof cel.f === "string") continue;
    const ms = mestres[cel.f.si];
    if (!ms) { cel.f = null; continue; }
    const dl = cel.lin - ms.lin, dc = cel.c - colNum(ms.col);
    cel.f = ms.f.replace(/("[^"]*")|(\$?)([A-Z]{1,3})(\$?)(\d+)(?![\d(])/g, (t, str, a, c, b, l) =>
      str ? str : `${a}${a ? c : colLetra(colNum(c) + dc)}${b}${b ? l : Number(l) + dl}`);
  }
  const mescladas = [...xml.matchAll(/<mergeCell ref="([A-Z]+)(\d+):([A-Z]+)(\d+)"/g)].map((m) =>
    ({ c1: colNum(m[1]), l1: Number(m[2]), c2: colNum(m[3]), l2: Number(m[4]) }));
  const validacoes = [...xml.matchAll(/<dataValidation\b([^>]*)>([\s\S]*?)<\/dataValidation>/g)].map((m) => ({
    tipo: (m[1].match(/type="(\w+)"/) || [])[1] || "",
    sqref: (m[1].match(/sqref="([^"]*)"/) || [])[1] || "",
    lista: desXml((m[2].match(/<formula1>([\s\S]*?)<\/formula1>/) || [])[1] || ""),
  })).filter((d) => d.tipo === "list");
  return { celulas, mescladas, validacoes, aba: aba.nome, caminho, abas: abas.map((a) => a.nome) };
}

// ---------- análise ----------
// Texto escrito na célula (não o resultado de uma fórmula: cabeçalho é texto fixo).
const texto = (cel) => (cel && !cel.f && typeof cel.v === "string" ? cel.v : "");
const RE = {
  // "De" e "Até" só valem sozinhos (cabeçalho "De" / "Até"), para não confundir com "Centro de Custo".
  entrada: /\b(inicio|entrada|chegada)\b|^de$/,
  saida: /\b(termino|saida|fim)\b|^ate$/,
  pausa: /\b(intervalo|pausa|refeicao)\b/,
  virada: /24 ?h|\+ ?24/,
  horas: /\bhoras?\b|\btotal\b/,
  lista: /centro de custo|projeto|commessa|comessa|canteiro|\bsede\b|\bcliente\b/,
  obs: /observ|atividade|justificativa|descricao/,
  data: /\b(data|dia)\b/,
};

/** Analisa a planilha lida e devolve o perfil, ou lança ErroAdaptador explicando o que faltou. */
export function analisar(pl) {
  const { celulas } = pl;
  const cel = (c, l) => celulas.get(`${colLetra(c)}${l}`);
  const linhas = [...celulas.values()];
  // Uma célula formatada no fim da aba não deve estender a busca pelos dias.
  const maxLin = Math.min(50000, Math.max(...linhas.map((x) => x.lin))), maxCol = Math.max(...linhas.map((x) => x.c));

  // 1. Bloco dos dias: a coluna com 28+ linhas seguidas de "dia" (data que soma 1, número 1..31, texto "01/...").
  const ehDia = (x, anterior) => {
    if (!x) return false;
    if (typeof x.f === "string") {
      const ref = x.f.match(/^\$?([A-Z]+)\$?(\d+)\+1$/);
      if (ref && ref[1] === x.col && Number(ref[2]) === x.lin - 1) return true;
    }
    if (typeof x.v === "number" && anterior && typeof anterior.v === "number" && Math.abs(x.v - anterior.v - 1) < 1e-9) return true;
    if (typeof x.v === "string" && /^\s*\d{1,2}\s*[\/\-.]/.test(x.v)) return true;
    return false;
  };
  let bloco = null;
  for (let c = 1; c <= Math.min(maxCol, 30); c++) {
    let ini = null, n = 0;
    for (let l = 1; l <= maxLin + 1; l++) {
      if (ehDia(cel(c, l), cel(c, l - 1))) { if (ini === null) ini = l - 1; n++; continue; }
      if (ini !== null && n >= 26 && (!bloco || n > bloco.n)) bloco = { col: c, ini, n };
      ini = null; n = 0;
    }
  }
  if (!bloco) throw new ErroAdaptador("Não encontrei as linhas dos dias do mês (uma linha por dia, do dia 1 ao 31).");
  // A primeira linha é a que "puxa" o mês (ou o dia 1); o bloco tem 31 linhas.
  // Datas escritas em todas as linhas (texto ou número): a linha antes da sequência é o cabeçalho, não o dia 1.
  const inicioValido = (x) => x && (typeof x.f === "string" || typeof x.v === "number" || (typeof x.v === "string" && /^\s*\d/.test(x.v)));
  if (!inicioValido(cel(bloco.col, bloco.ini))) bloco.ini++;
  const colData = bloco.col, lin1 = bloco.ini, linFim = lin1 + 30;
  const primeiro = cel(colData, lin1);

  // 2. Cabeçalho de cada coluna: os textos das linhas logo acima do bloco (mesclagens valem para todas as colunas cobertas).
  //    Sobe a partir da linha acima do primeiro dia: pula até 2 linhas vazias antes do primeiro texto
  //    e para na primeira vazia depois dele (assim não pega dados do topo, como o nome da empresa).
  const cabecalho = {}, baixo = {};
  const textoEm = (c, l) => {
    const t = texto(cel(c, l));
    if (t) return t;
    const mg = pl.mescladas.find((m) => c >= m.c1 && c <= m.c2 && l >= m.l1 && l <= m.l2);
    return mg ? texto(cel(mg.c1, mg.l1)) : "";
  };
  for (let c = 1; c <= maxCol; c++) {
    const partesTxt = [];
    let vazias = 0;
    for (let l = lin1 - 1; l >= Math.max(1, lin1 - 5); l--) {
      const t = textoEm(c, l);
      if (!t) { if (partesTxt.length || ++vazias > 2) break; continue; }
      if (!partesTxt.includes(t)) partesTxt.unshift(t);
      baixo[c] ??= t;
    }
    cabecalho[c] = partesTxt.join(" / ");
  }
  const cab = (c) => sem(cabecalho[c].replace(/ \/ /g, " "));

  // 3. Coluna das horas do dia: fórmula na linha do dia que usa outras colunas da mesma linha.
  //    Os sinais dela dizem quem é entrada (-), saída (+) e intervalo (-).
  const sinais = {};
  let colHoras = null;
  for (let c = 1; c <= maxCol; c++) {
    const f = cel(c, lin1 + 1)?.f || cel(c, lin1)?.f;
    if (typeof f !== "string" || c === colData) continue;
    const refs = [...f.matchAll(/(?<![A-Z$])\$?([A-Z]{1,3})\$?(\d+)(?![\d(])/g)].filter((m) => Number(m[2]) === (cel(c, lin1 + 1)?.f ? lin1 + 1 : lin1));
    const cols = new Set(refs.map((m) => colNum(m[1])));
    if (cols.size < 2 || cols.has(c)) continue;
    colHoras = c;
    Object.assign(sinais, sinaisDaFormula(f));
    break;
  }

  // 4. Colunas de horário: hora no formato, ou usadas na fórmula das horas, ou com cabeçalho de entrada/saída.
  const listaDaValidacao = (c) => pl.validacoes.find((d) => d.sqref.split(/\s+/).some((r) => {
    const [a, b = a] = r.split(":"); const pa = partes(a), pb = partes(b);
    return pa && pb && c >= colNum(pa.col) && c <= colNum(pb.col) && lin1 + 1 >= pa.lin && lin1 + 1 <= pb.lin;
  }));
  // Largura da tabela: até a última coluna com cabeçalho contínuo a partir da coluna da data (lacunas de até 1).
  let fimTabela = colData;
  // Célula de cabeçalho mesclada sem texto (ex.: duas linhas unidas) também conta como parte da tabela.
  const mescladaNoCabecalho = (c) => pl.mescladas.some((m) => c >= m.c1 && c <= m.c2 && m.l2 < lin1 && m.l2 >= lin1 - 3);
  for (let c = colData + 1, falta = 0; c <= maxCol; c++) {
    if (cabecalho[c] || mescladaNoCabecalho(c)) { fimTabela = c; falta = 0; }
    else if (++falta > 1) break;
  }
  const entradas = [], saidas = [];
  let colPausa = null, colVirada = null, colObs = null;
  const listas = [];
  for (let c = 1; c <= fimTabela; c++) {
    if (c === colData || c === colHoras) continue;
    const dv = listaDaValidacao(c);
    const sinal = sinais[colLetra(c)];
    const formatoHora = [lin1, lin1 + 1, lin1 + 2].some((l) => cel(c, l)?.fmt === "hora");
    // O nível do cabeçalho mais perto dos dados decide; se ele não diz nada, junta com os de cima.
    // Coluna usada na fórmula das horas é horário: só pode ser entrada, saída ou intervalo.
    const niveis = (cabecalho[c] || "").split(" / ");
    let tipo = null;
    for (let k = niveis.length - 1; k >= 0 && !tipo; k--) tipo = classificar(sem(niveis.slice(k).join(" ")), !!sinal);
    if (dv && /^"?x\s*,\s*xx/i.test(dv.lista)) tipo = "virada";
    if (!tipo && dv && !sinal) tipo = "lista";
    // Coluna com cabeçalho e texto escrito nos dias (sem fórmula nem horário), ex.: "Local": também é uma escolha.
    if (!tipo && !sinal && !formatoHora && cabecalho[c] && c > colData) {
      let texto = 0, formula = 0;
      for (let l = lin1; l <= linFim; l++) { const x = cel(c, l); if (typeof x?.f === "string") formula++; else if (typeof x?.v === "string" && x.v.trim()) texto++; }
      if (!formula && texto) tipo = "lista";
    }
    // Sem cabeçalho: só é horário se a fórmula das horas usa a coluna (ou, sem fórmula, se tem formato de hora).
    if (!tipo && (sinal || (formatoHora && !colHoras))) tipo = sinal === "+" ? "saida" : "entrada";
    if (tipo === "virada") colVirada = c;
    else if (tipo === "pausa") colPausa = c;
    else if (tipo === "obs") colObs ??= c;
    else if (tipo === "lista") listas.push({ col: colLetra(c), rotulo: rotuloLista(cabecalho[c], baixo[c]), validacao: dv?.lista || "" });
    else if (tipo === "saida") saidas.push(c);
    else if (tipo === "entrada") entradas.push(c);
  }
  // Intervalo sem cabeçalho claro: coluna subtraída na fórmula que sobra depois de formar os pares.
  const pares = [];
  for (const e of entradas.sort((a, b) => a - b)) {
    const s = saidas.find((x) => x > e && !pares.some((p) => p[1] === x));
    if (s) pares.push([e, s]);
  }
  if (!pares.length) throw new ErroAdaptador("Não encontrei as colunas de entrada e saída dos horários.");
  if (colPausa === null) {
    const sobra = entradas.find((e) => !pares.some((p) => p[0] === e));
    if (sobra && sinais[colLetra(sobra)] === "-") colPausa = sobra;
  }

  // 5. Total do mês: SUM das horas do dia nas linhas do bloco.
  let total = null;
  if (colHoras) {
    const L = colLetra(colHoras);
    const re = new RegExp(`SUM\\(\\$?${L}\\$?${lin1}:\\$?${L}\\$?${linFim}\\)`);
    const achado = linhas.find((x) => typeof x.f === "string" && re.test(x.f) && (x.lin < lin1 || x.lin > linFim));
    if (achado) total = { ref: `${achado.col}${achado.lin}`, formula: achado.f };
  }

  // 6. Mês: a célula que a primeira data usa, ou o rótulo "Mês" com o valor ao lado. Ano separado, se houver.
  const mes = acharMes(pl, primeiro, cel, maxCol, lin1);
  // 7. Funcionário: rótulo "Nome"/"Funcionário"/"Colaborador" com o valor ao lado (ou embaixo).
  const funcionario = acharRotulo(pl, cel, maxCol, lin1, /funcionario|colaborador/) || acharRotulo(pl, cel, maxCol, lin1, /\bnome\b/);
  // Cliente final e local (ex.: "Cliente :" / "Local :" no topo), para o cabeçalho do comprovante.
  const clienteFinal = acharRotulo(pl, cel, maxCol, lin1, /^cliente\s*:?$/);
  const local = acharRotulo(pl, cel, maxCol, lin1, /^local\s*:?$/);

  // 8. Opções de cada lista: da validação (lista escrita ou intervalo da planilha) ou de uma tabela com o mesmo nome.
  for (const ls of listas) {
    ls.opcoes = opcoesDaLista(ls, pl, cel, lin1, linFim);
    // Opção mais usada nos dias da planilha: sugestão de padrão para os pontos novos.
    const usos = {};
    for (let l = lin1; l <= linFim; l++) {
      const v = cel(colNum(ls.col), l)?.v;
      if (v !== null && v !== undefined && String(v).trim() && ls.opcoes.includes(String(v))) usos[String(v)] = (usos[String(v)] || 0) + 1;
    }
    ls.maisUsado = Object.entries(usos).sort((x, y) => y[1] - x[1])[0]?.[0] || ls.opcoes[0] || "";
  }

  return {
    versao: VERSAO_ADAPTADOR,
    aba: pl.aba,
    caminho: pl.caminho,
    colData: colLetra(colData),
    linhaInicial: lin1,
    linhaFinal: linFim,
    pares: pares.map(([e, s]) => ({ entrada: colLetra(e), saida: colLetra(s), rotulo: rotuloPar(cabecalho[e], cabecalho[s]) })),
    pausa: colPausa ? colLetra(colPausa) : null,
    virada: colVirada ? colLetra(colVirada) : null,
    horas: colHoras ? colLetra(colHoras) : null,
    formulaHoras: colHoras ? cel(colHoras, lin1 + 1)?.f || cel(colHoras, lin1)?.f : null,
    observacao: colObs ? colLetra(colObs) : null,
    listas,
    total,
    mes,
    funcionario,
    clienteFinal,
    local,
    primeiraData: { ref: `${colLetra(colData)}${lin1}`, formula: typeof primeiro?.f === "string" ? primeiro.f : null, valor: primeiro?.v ?? null },
    cabecalhos: Object.fromEntries(Object.entries(cabecalho).filter(([, t]) => t).map(([c, t]) => [colLetra(Number(c)), t])),
  };
}

/** Tipo de uma coluna pelo texto do cabeçalho. Coluna de horário (usada na fórmula) não vira lista nem observação. */
function classificar(h, horario) {
  if (!h) return null;
  if (RE.virada.test(h)) return "virada";
  if (RE.pausa.test(h)) return "pausa";
  if (RE.saida.test(h)) return "saida";
  if (RE.entrada.test(h)) return "entrada";
  if (horario) return null;
  if (RE.obs.test(h)) return "obs";
  if (RE.lista.test(h)) return "lista";
  return null;
}

/** Sinal de cada coluna numa fórmula de horas: + (soma, saída) ou - (subtrai, entrada/intervalo). Ignora comparações. */
export function sinaisDaFormula(f) {
  const s = f.replace(/\$/g, "").replace(/\([A-Z]+\d+\s*[<>]=?\s*[A-Z]+\d+\)/g, "0").replace(/\*24/g, "");
  const out = {};
  // Percorre com uma pilha de sinais para parênteses: -(E-D) inverte o sinal de dentro.
  const pilha = [1];
  let sinal = 1;
  const tokens = s.match(/[A-Z]+\d+|[()+\-]|[^A-Z()+\-]+/g) || [];
  for (const t of tokens) {
    if (t === "+") sinal = 1;
    else if (t === "-") sinal = -1;
    else if (t === "(") { pilha.push(pilha.at(-1) * sinal); sinal = 1; }
    else if (t === ")") { pilha.pop(); sinal = 1; }
    else if (/^[A-Z]+\d+$/.test(t)) { const col = t.match(/^[A-Z]+/)[0]; out[col] ??= pilha.at(-1) * sinal > 0 ? "+" : "-"; sinal = 1; }
  }
  return out;
}

const curto = (t) => String(t || "").replace(/\s+/g, " ").trim();
function rotuloLista(t, perto) {
  // Cabeçalho em pedaços curtos ("Centro / de / Custo") vira uma frase; senão, o texto da célula mais perto
  // dos dias ("Centro de Custo / Projeto"), ou só o fim dele se for longo.
  const p = curto(t).split(" / "), q = curto(perto || t);
  const s = p.every((x) => x.length <= 12) ? p.join(" ") : q.length <= 28 ? q : q.split(" / ").at(-1);
  return s.length > 40 ? s.slice(0, 40) : s || "Lista";
}
function rotuloPar(a, b) {
  // Parte comum dos cabeçalhos (ex.: "Manhã" em "Manhã / De" e "Manhã / Até"; "MANHÃ" em "HORA ENTRADA MANHÃ").
  const pa = curto(a).split(" / "), pb = curto(b).split(" / ");
  const comum = pa.filter((x) => pb.includes(x) && !RE.entrada.test(sem(x)) && !RE.saida.test(sem(x)));
  if (comum.length) return comum.at(-1);
  const pal = sem(a).match(/\b(manha|tarde|noite)\b/);
  if (pal) return pal[1] === "manha" ? "Manhã" : pal[1][0].toUpperCase() + pal[1].slice(1);
  return "";
}

const MESES = ["janeiro", "fevereiro", "marco", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
function acharMes(pl, primeiro, cel, maxCol, lin1) {
  const refsPrimeira = typeof primeiro?.f === "string" ? [...primeiro.f.matchAll(/\$?([A-Z]{1,3})\$?(\d+)(?![\d(])/g)].map((m) => `${m[1]}${m[2]}`) : [];
  // Fórmula simples (=G11): é a célula do mês.
  if (refsPrimeira.length === 1 && /^\$?[A-Z]+\$?\d+$/.test(primeiro.f)) {
    return { tipo: "data", ref: refsPrimeira[0] };
  }
  const rot = acharRotulo(pl, cel, maxCol, lin1, /^m[eê]s\b|\bm[eê]s\s*:?$|^mes\b/i, true);
  const ano = acharRotulo(pl, cel, maxCol, lin1, /^ano\b/i, true);
  if (rot) {
    const v = pl.celulas.get(rot.ref)?.v;
    if (typeof v === "string" && MESES.includes(sem(v))) return { tipo: "nome", ref: rot.ref, ano: ano?.ref || null };
    return { tipo: "data", ref: rot.ref };
  }
  if (typeof primeiro?.v === "number" && primeiro.v === 1) return { tipo: "dia1", ref: null };
  // Data do dia 1 escrita direto na primeira linha (as outras somam 1): ela mesma é o mês.
  if (typeof primeiro?.v === "number" && primeiro.v > 365 && typeof primeiro.f !== "string") return { tipo: "data", ref: `${primeiro.col}${primeiro.lin}` };
  return null;
}

function acharRotulo(pl, cel, maxCol, lin1, re, exato = false) {
  for (const x of pl.celulas.values()) {
    if (x.lin >= lin1 || typeof x.v !== "string") continue;
    const t = sem(x.v);
    if (!(exato ? re.test(t) : re.test(t)) || t.length > 60) continue;
    // Valor ao lado (até 6 colunas à direita) ou logo abaixo.
    for (let c = x.c + 1; c <= Math.min(maxCol, x.c + 6); c++) {
      const v = cel(c, x.lin);
      if (v && v.v !== null && v.v !== "" && !(typeof v.v === "string" && /:\s*$/.test(v.v))) return { ref: `${v.col}${v.lin}`, rotulo: x.v.trim() };
    }
    const abaixo = cel(x.c, x.lin + 1);
    if (abaixo && abaixo.v !== null && abaixo.v !== "") return { ref: `${abaixo.col}${abaixo.lin}`, rotulo: x.v.trim() };
  }
  return null;
}

// Opções da lista e de onde vêm (origem), para o gerador gravar itens novos num espaço livre:
// faixa da validação (ex.: legenda B47:B63) ou tabela com o mesmo nome (ex.: COMESSAS, com a descrição ao lado).
function opcoesDaLista(ls, pl, cel, lin1, linFim) {
  const v = ls.validacao;
  if (v.startsWith('"')) return v.replace(/^"|"$/g, "").split(",").map((s) => s.trim()).filter(Boolean);
  const r = v.replace(/\$/g, "").match(/^([A-Z]+)(\d+):([A-Z]+)(\d+)$/);
  if (r) {
    if (Number(r[4]) > 1048576 || Number(r[4]) - Number(r[2]) > 10000)
      throw new ErroAdaptador("A lista de opções é muito extensa. Reduza o intervalo na planilha.");
    ls.origem = { col: r[1], l1: Number(r[2]), l2: Number(r[4]) };
    const out = [];
    for (let l = Number(r[2]); l <= Number(r[4]); l++) {
      const t = cel(colNum(r[1]), l)?.v;
      if (t !== null && t !== undefined && String(t).trim() && String(t).trim() !== "--" && !out.includes(String(t))) out.push(String(t));
    }
    return out;
  }
  // Sem validação: procura uma tabela fora do bloco com o mesmo nome no cabeçalho (ex.: "COMESSAS").
  const alvo = sem(ls.rotulo).replace(/s$/, "").replace(/mm/, "m");
  for (const x of pl.celulas.values()) {
    // A própria coluna (cabeçalho e dias) não é tabela de opções.
    if (typeof x.v !== "string" || x.col === ls.col) continue;
    const t = sem(x.v).replace(/s$/, "").replace(/mm/, "m");
    if (t !== alvo) continue;
    const out = [], descricoes = {};
    let ultima = x.lin;
    for (let l = x.lin + 1; l <= x.lin + 60; l++) {
      const y = cel(x.c, l);
      if (y && y.v !== null && String(y.v).trim()) {
        const cod = String(y.v).trim();
        out.push(cod);
        const d = cel(x.c + 1, l)?.v;
        if (d !== null && d !== undefined && String(d).trim()) descricoes[cod] = String(d).trim();
        ultima = l;
      }
    }
    if (out.length) {
      ls.origem = { col: x.col, l1: x.lin + 1, l2: x.lin + 60, descricao: colLetra(x.c + 1), ultima };
      ls.descricoes = descricoes;
      return out;
    }
  }
  // Sem tabela: as opções são os valores já escritos nos dias (sem repetir). Itens novos ficam só no app.
  const vistos = [];
  for (let l = lin1; l <= linFim; l++) {
    const t = cel(colNum(ls.col), l)?.v;
    if (t !== null && t !== undefined && String(t).trim() && String(t).trim() !== "--" && !vistos.includes(String(t).trim())) vistos.push(String(t).trim());
  }
  return vistos;
}
