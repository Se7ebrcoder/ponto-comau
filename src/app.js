import { MAX_BACKUP, ErroBackup, gerarBackup, validarBackup, gravarRestauracao, mesclarGastos } from "./dados/backup.js";
import { CHAVE_GASTOS, lerGastos, gastosVisiveis, travado } from "./dados/gastos.js";
import { sincronizarGastos, pendenciasGastos } from "./nuvem/gastos.js";
import { telaGastos, acoesGastos, formularioGasto, exportarGastos } from "./telas/gastos.js";
import { conectar, desconectar, estadoPainel, aoMudarPainel, registrarMudancas, enviarFila } from "./nuvem/sincronizacao.js";
import { MIME_XLSM, MIME_XLSX, deBase64 } from "./nucleo/arquivos.js";
import { MESES, SEMANA, pad, semAcento, dataDe, dataBR, horaOk } from "./nucleo/datas.js";
import {
  minutosDe, batidasNGC, pausaMinutos, periodosVazios, soValidos, minutosTrabalhados, fmtHM, viraDia, periodosDoPonto,
} from "./nucleo/horas.js";
import { registrosDoMes, registrosDoPeriodo } from "./nucleo/registros.js";
import { lerPlanilha, analisar, conferirTamanho, ErroAdaptador, VERSAO_ADAPTADOR } from "./planilha/adaptador.js";
import { ErroGeracao } from "./planilha/geracao.js";
import { exportarMes, exportarPeriodo, criarComprovante } from "./planilha/exportacao.js";
import {
  aplicarAjustes, valorLista, confLista, rotuloPar as rotuloDoPar, listasDe as listasDoModelo,
  opcoesLista as opcoesDoModelo, rotuloOpcao as rotuloDaOpcao, padraoLista as padraoDoModelo,
} from "./planilha/listas.js";

const CHAVE = "ponto-comau.v1";
const CHAVE_MODELO = "ponto-comau.modelo";
// Um modelo de planilha por cliente. A COMAU fica na chave antiga; os outros em "ponto-comau.modelo-<id>"
// (GME e NGC já eram assim). Clientes novos ganham um id próprio ao importar a planilha.
const chaveModelo = (id) => (id === "comau" ? CHAVE_MODELO : `${CHAVE_MODELO}-${id}`);
const NOMES_ANTIGOS = { comau: "COMAU", gme: "GME", ngc: "NGC" };
const CHAVE_TEMA = "ponto-comau.tema";
const ROTULO_GERAR = "Gerar planilha de horas";

const $ = (sel, raiz = document) => raiz.querySelector(sel);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// ---------- Datas ----------
const chaveData = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const horaAgora = (d = new Date()) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const dataExtensa = (d) => cap(d.toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" }));
const curta = (chave) => `${chave.slice(8, 10)}/${chave.slice(5, 7)}`;

// Máscara do campo de hora digitado: "1515" vira "15:15".
function mascaraHora(el) {
  const d = el.value.replace(/\D/g, "").slice(0, 4);
  el.value = d.length > 2 ? `${d.slice(0, 2)}:${d.slice(2)}` : d;
}
// Ao sair do campo completa formas curtas: "9" → 09:00, "15" → 15:00, "930" → 09:30.
function completarHora(el) {
  const d = el.value.replace(/\D/g, "");
  if (!d) return;
  const n = d.length <= 2 ? d.padStart(2, "0") + "00" : d.padStart(4, "0");
  el.value = `${n.slice(0, 2)}:${n.slice(2, 4)}`;
}

// ---------- Cálculos ----------
// Pares entrada/saída em texto ("08:00–11:00"), mais a batida sem par, se houver.
function paresDoPonto(periodos) {
  const b = batidasNGC(soValidos(periodos)), pares = [];
  for (let k = 0; k < b.length; k += 2) pares.push({ de: b[k].h, ate: b[k + 1]?.h || "" });
  return pares;
}
// Início e fim de um ponto com vários pares (lista e sobreposição): da primeira batida à última saída.
// Sem nenhum par, a única batida. Esse ponto nunca fica "sem fim".
function resumoPeriodos(periodos) {
  const pares = paresDoPonto(periodos), completos = pares.filter((p) => p.ate);
  const inicio = pares[0]?.de || "";
  return { inicio, fim: completos.at(-1)?.ate || inicio };
}
const textoPeriodos = (r) => paresDoPonto(r.periodos || []).map(({ de, ate }) => `${de}–${ate || "--:--"}`).join(" · ");

// ---------- Backup ----------
const ARQUIVO_BACKUP = "backup-pontos.json";
const PASTA_BACKUP = "Backup Pontos";
const INTERVALO_BACKUP = 24 * 60 * 60 * 1000;
const ADIAMENTO_BACKUP = 6 * 60 * 60 * 1000; // "Depois": o lembrete volta em 6 horas
// No Android, o navegador pode gravar direto numa pasta; se não puder, o arquivo vai para Downloads.
const ehAndroid = /Android/i.test(navigator.userAgent);
const temPastaNoAparelho = ehAndroid && !!window.showDirectoryPicker;

// ---------- Armazenamento local ----------
const PADRAO = { registros: {}, config: { jantarPadrao: true, ultimoBackup: null, lembreteBackup: null, alteradoEm: null, pastaBackup: null, pastaFalhou: false } };
let dados = carregar();
// { [cliente]: { nome, arquivo, importadoEm, funcionario, base64, perfil, listas, zerarVazios } }
let modelos = carregarModelos();

// Cada cliente tem seus pontos: o mesmo dia pode ter um ponto de cada cliente.
function chaveRegistro(data, cliente) { return cliente && cliente !== "comau" ? `${data}#${cliente}` : data; }

// Pontos antigos não têm cliente: períodos indicam NGC; almoço ou commessa, GME; os demais são da COMAU.
function normalizarRegistros(registros) {
  const saida = {};
  for (const { taxa, ...r } of Object.values(registros)) {
    const cliente = r.cliente || (r.periodos ? "ngc" : r.almocoSaida || r.commessa ? "gme" : "comau");
    // NGC: pontos salvos antes sem o Até deixam de ficar "sem fim".
    saida[chaveRegistro(r.data, cliente)] = { ...r, cliente, ...(r.periodos ? resumoPeriodos(r.periodos) : {}) };
  }
  return saida;
}

// O valor hora foi removido do app (gerava conflito entre os funcionários): nenhum preço fica guardado.
function semPreco(config) {
  const { taxaPadrao, taxaPadraoGME, taxaPadraoNGC, ...resto } = config;
  return resto;
}

function carregar() {
  try {
    const salvo = JSON.parse(localStorage.getItem(CHAVE));
    if (salvo && salvo.registros) return { registros: normalizarRegistros(salvo.registros), config: semPreco({ ...PADRAO.config, ...salvo.config }) };
  } catch { /* sem dados ou armazenamento bloqueado */ }
  return structuredClone(PADRAO);
}

function carregarModelos() {
  const m = {};
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k !== CHAVE_MODELO && !k.startsWith(`${CHAVE_MODELO}-`)) continue;
      const id = k === CHAVE_MODELO ? "comau" : k.slice(CHAVE_MODELO.length + 1);
      try { const v = JSON.parse(localStorage.getItem(k)); if (v?.base64) m[id] = v; } catch { /* modelo corrompido: ignora */ }
    }
  } catch { /* armazenamento bloqueado */ }
  // Antes havia um modelo só, guardado sempre na mesma chave, que podia ser o da GME.
  if (m.comau && !m.comau.perfil && /gme/i.test(m.comau.arquivo || "")) {
    m.gme = m.gme || m.comau;
    delete m.comau;
    try { localStorage.setItem(chaveModelo("gme"), JSON.stringify(m.gme)); localStorage.removeItem(CHAVE_MODELO); } catch { /* tenta de novo na próxima abertura */ }
  }
  return m;
}

/** Guarda o modelo de um cliente (lança erro se o armazenamento estiver cheio). */
function guardarModelo(id, m) {
  localStorage.setItem(chaveModelo(id), JSON.stringify(m));
  modelos[id] = m;
  registrarMudancas(dados, modelos);
}

const ORDEM_ANTIGA = ["comau", "gme", "ngc"];
const clientesComModelo = () => Object.keys(modelos).filter((c) => modelos[c]).sort((a, b) =>
  ((ORDEM_ANTIGA.indexOf(a) + 1) || 99) - ((ORDEM_ANTIGA.indexOf(b) + 1) || 99) || String(modelos[a].importadoEm).localeCompare(String(modelos[b].importadoEm)));
// Clientes com modelo ou com pontos salvos (um ponto pode ser de um cliente cujo modelo saiu do aparelho).
const clientesConhecidos = () => [...new Set([...clientesComModelo(), ...Object.values(dados.registros).map((r) => r.cliente)])];
const variosClientes = () => clientesComModelo().length > 1;
const nomeCliente = (id) => modelos[id]?.nome || NOMES_ANTIGOS[id] || String(id || "").toUpperCase();
function clienteInicial() {
  const salvo = dados.config.cliente;
  if (salvo && modelos[salvo]) return salvo;
  return clientesComModelo()[0] || "comau";
}

// ---------- Layout do ponto: vem do perfil da planilha do cliente (adaptador) ----------
const perfilDe = (id = ui.cliente) => modelos[id]?.perfil || null;
// Sem perfil (modelo antigo ainda sendo analisado): GME e NGC têm três pares; os demais, início e fim.
const nPares = (id = ui.cliente) => perfilDe(id)?.pares?.length || (id === "gme" || id === "ngc" ? 3 : 1);
const modoPares = (id = ui.cliente) => nPares(id) > 1;
const temColunaPausa = (id = ui.cliente) => (perfilDe(id) ? !!perfilDe(id).pausa : !modoPares(id));
const rotuloPar = (i) => rotuloDoPar(i, modelos[ui.cliente]);
const listasDe = () => listasDoModelo(modelos[ui.cliente]);
const opcoesLista = (ls) => opcoesDoModelo(ls, modelos[ui.cliente]);
const rotuloOpcao = (ls, codigo) => rotuloDaOpcao(ls, codigo, modelos[ui.cliente]);
const padraoLista = (ls) => padraoDoModelo(ls, modelos[ui.cliente]);

const NOVO_ITEM = "__novo__";
const opcaoHtml = (valor, rotulo, atual) => `<option value="${esc(valor)}" ${valor === atual ? "selected" : ""}>${esc(rotulo)}</option>`;
function campoLista(ls, id, atual, rotulo) {
  const lista = opcoesLista(ls);
  const valor = String(atual ?? "");
  const conhecida = !valor || lista.some((c) => c.codigo === valor);
  return `<select id="${id}" class="opcao" data-col="${ls.col}" data-atual="${esc(valor)}" aria-label="${esc(rotulo)}">
      ${opcaoHtml("", "—", valor)}
      ${lista.map((c) => opcaoHtml(c.codigo, rotuloOpcao(ls, c.codigo), valor)).join("")}
      ${conhecida ? "" : opcaoHtml(valor, valor, valor)}
      ${opcaoHtml(NOVO_ITEM, `+ Adicionar ${ls.rotulo.toLowerCase()}…`, "")}
    </select>`;
}

// alterou: false quando o que mudou não precisa de um novo backup (ex.: a data do próprio backup).
function salvar({ alterou = true, registros = dados.registros } = {}) {
  const proximo = { registros, config: { ...dados.config } };
  if (alterou) proximo.config.alteradoEm = new Date().toISOString();
  try {
    localStorage.setItem(CHAVE, JSON.stringify(proximo));
  } catch {
    mostrarErro("Não foi possível salvar", "O armazenamento do aparelho está cheio ou bloqueado. Libere espaço e tente novamente.");
    return false;
  }
  dados = proximo;
  registrarMudancas(dados, modelos);
  return true;
}

async function pedirPersistencia() {
  try { if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist(); } catch { /* opcional */ }
}

function paraBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let texto = "";
  for (let i = 0; i < bytes.length; i += 0x8000) texto += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(texto);
}

// ---------- Tema: automático (segue o aparelho), claro ou escuro ----------
const midiaEscura = matchMedia("(prefers-color-scheme: dark)");
function temaEscolhido() {
  try { return localStorage.getItem(CHAVE_TEMA) || "auto"; } catch { return "auto"; }
}
const temaEfetivo = () => { const t = temaEscolhido(); return t === "auto" ? (midiaEscura.matches ? "dark" : "light") : t; };
function aplicarTema() {
  const t = temaEfetivo();
  document.documentElement.dataset.theme = t;
  $('meta[name="theme-color"]').content = t === "light" ? "#f5f7fa" : "#0a0c11";
}
function escolherTema(t) {
  try { localStorage.setItem(CHAVE_TEMA, t); } catch { /* vale só nesta sessão */ }
  aplicarTema();
  if (ui.aba === "ajustes") render();
}
midiaEscura.addEventListener("change", () => { if (temaEscolhido() === "auto") aplicarTema(); });

// ---------- Estado da interface ----------
const hoje = new Date();
const ui = { aba: "inicio", ano: hoje.getFullYear(), mes: hoje.getMonth() + 1, cliente: clienteInicial() };

// `original` é a data do registro em edição (ou null se novo).
let form;
const listasPadrao = () => Object.fromEntries(listasDe().map((ls) => [ls.col, padraoLista(ls)]));
const formNovo = (data = chaveData(new Date())) => ({
  data, inicio: "", fim: "", jantar: !modoPares() && temColunaPausa() && dados.config.jantarPadrao, almocoSaida: "", almocoVolta: "",
  // Vários pares: campos De/Até; um par: início, fim e pausa.
  periodos: modoPares() ? periodosVazios(nPares()) : undefined,
  listas: listasPadrao(), obs: "", original: null, alterado: false,
});
const formDe = (r) => ({
  data: r.data, inicio: r.inicio || "", fim: r.fim || "", jantar: !!r.jantar, almocoSaida: r.almocoSaida || "", almocoVolta: r.almocoVolta || "",
  periodos: modoPares() ? periodosDoPonto(r, nPares()) : undefined,
  listas: Object.fromEntries(listasDe().map((ls) => [ls.col, valorLista(r, ls) ?? padraoLista(ls)])),
  obs: r.obs || "", original: r.data, alterado: false,
});
function navegar(aba, { manterForm = false, outrosClientes = true } = {}) {
  ui.aba = aba;
  document.querySelectorAll(".abas button").forEach((b) =>
    b.dataset.aba === aba ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current"));
  if (aba === "registrar" && !manterForm) {
    // Já estava com o ponto de hoje aberto (ex.: voltou para o app): recarrega sem repetir o aviso.
    const jaAberto = form?.doCalendario && form.original === chaveData(new Date());
    abrirHoje({ avisarAbertura: !jaAberto, outrosClientes });
  } else render();
  $("#conteudo").scrollTop = 0;
  if (aba === "gastos") enviarGastos();
}

// Tela Registrar no dia de hoje: se hoje já tem ponto salvo, ele abre preenchido para editar.
// Com outrosClientes, um ponto de hoje só de outro cliente troca para o layout dele (com aviso).
function abrirHoje({ avisarAbertura = false, outrosClientes = false } = {}) {
  form = formNovo();
  render();
  const hoje = form.data;
  const meu = dados.registros[chaveRegistro(hoje, ui.cliente)];
  if (meu) {
    form = { ...formDe(meu), doCalendario: true };
    render();
    if (avisarAbertura) avisar(meu.fim || meu.periodos ? "Ponto de hoje aberto para editar" : `Ponto de hoje em aberto: início às ${meu.inicio}`);
    return;
  }
  if (outrosClientes && clientesConhecidos().some((c) => c !== ui.cliente && dados.registros[chaveRegistro(hoje, c)])) escolherData(hoje);
}

function render() {
  clearTimeout(timerRelogio);
  const telas = {
    inicio: ["Início", "", telaInicio, ""],
    registrar: ["Registrar", dataExtensa(new Date()), telaRegistrar,
      '<button class="link mudo" data-acao="limpar">Limpar</button><button class="primario" data-acao="salvar">Salvar</button>'],
    registros: ["Registros", "Horas do mês", telaRegistros, `<button class="primario" data-acao="gerar">${ROTULO_GERAR}</button>`],
    ajustes: ["Ajustes", "Preferências do app", telaAjustes, ""],
  };
  if (ui.aba === "gastos") telas.gastos = ["Gastos", "Para reembolso",
    () => telaGastos(ui, esc, navegacaoMes()), acoesGastos(ui)];
  if (ui.aba === "gasto") telas.gasto = [editorGasto.titulo, "Para reembolso", editorGasto.tela, editorGasto.acoes];
  const [titulo, sub, tela, acoes] = telas[ui.aba];
  $(".app").dataset.tela = ui.aba;
  $("#cab-titulo").textContent = titulo;
  $("#cab-sub").textContent = sub;
  $("#conteudo").innerHTML = (["gasto", "gastos"].includes(ui.aba) ? "" : seletorCliente()) + tela();
  $("#acoes").innerHTML = acoes;
  if (ui.aba === "gasto") editorGasto.montar();
  if (ui.aba === "inicio") atualizarRelogio();
  if (ui.aba === "registrar") atualizarCalculo();
  if (ui.aba === "registros") $('[data-acao="gerar"]').disabled = !registrosDoMes(dados.registros, ui.cliente, ui.ano, ui.mes).length;
  atualizarFaixaBackup();
}

// Só aparece com mais de um modelo: pontos, totais, planilha e comprovante seguem o cliente escolhido.
function seletorCliente() {
  if (!variosClientes()) return "";
  const opcao = (c) => `<button data-acao="cliente" data-valor="${esc(c)}" aria-pressed="${ui.cliente === c}">${esc(nomeCliente(c))}</button>`;
  return `<div class="linha clientes">
      <span class="lbl-forte">Cliente</span>
      <div class="seg" role="group" aria-label="Cliente">${clientesComModelo().map(opcao).join("")}</div>
    </div>`;
}

function trocarCliente(cliente) {
  ui.cliente = cliente;
  dados.config.cliente = cliente;
  salvar();
  if (ui.aba === "registrar") abrirHoje();
  else render();
}

// ---------- Tela: Início ----------
let timerRelogio;

function pontoDeHoje(agora) {
  const data = chaveData(agora);
  const salvo = dados.registros[chaveRegistro(data, ui.cliente)];
  const f = salvo ? formDe(salvo) : formNovo(data);
  // Pausa escolhida na tela Início antes da primeira batida do dia.
  if (!salvo && ui.pausaHoje?.data === data) f.jantar = ui.pausaHoje.jantar;
  return f;
}

function proximaBatida(f) {
  if (f.periodos) return f.periodos.flat().findIndex((h) => !h);
  return !f.inicio ? 0 : !f.fim ? 1 : -1;
}

function entradaAberta(f) {
  if (!f.periodos) return f.fim ? "" : f.inicio;
  const ultimo = paresDoPonto(f.periodos).at(-1);
  return ultimo && !ultimo.ate ? ultimo.de : "";
}

// A batida rápida sempre pertence a hoje. Um turno ainda aberto de ontem
// pode ser concluído no formulário da data original, inclusive após a meia-noite.
function atalhoTurnoAnterior(agora) {
  const ontem = new Date(agora);
  ontem.setDate(ontem.getDate() - 1);
  const data = chaveData(ontem);
  const ponto = dados.registros[chaveRegistro(data, ui.cliente)];
  if (!ponto || !entradaAberta(ponto)) return "";
  return `<button class="link encostado" data-acao="editar" data-data="${data}">Concluir ponto de ontem</button>`;
}

function telaInicio() {
  const agora = new Date();
  const f = pontoDeHoje(agora);
  const proxima = proximaBatida(f);
  const rotulos = f.periodos ? ["entrada", "saída"] : ["início", "fim"];
  const pausa = f.periodos ? 0 : pausaMinutos(f);
  const entrada = entradaAberta(f);
  const situacao = !f.original ? "Nenhum ponto hoje" : entrada ? "" : `Hoje: ${fmtHM(minutosTrabalhados(f))} h registradas`;
  // As caixas aceitam digitação: o horário é salvo ao sair do campo.
  const campo = (nome, id, hora) => `<label class="hora-hoje"><dt>${nome}</dt><dd>${campoHora(id, hora || "", nome)}</dd></label>`;
  const campos = f.periodos ? f.periodos.map(([de, ate], i) => `
      <div class="par-hoje"><dt>${esc(rotuloPar(i))}</dt><dd>${campoHora(`h-p${i}-0`, de || "", `${rotuloPar(i)}: de`)}</dd><dd>${campoHora(`h-p${i}-1`, ate || "", `${rotuloPar(i)}: até`)}</dd></div>`).join("")
    : campo("Início", "h-inicio", f.inicio) + campo("Fim", "h-fim", f.fim);
  return `<section class="inicio" aria-label="Início" data-data="${f.data}">
    <div class="mostrador" aria-hidden="true">
      <div class="disco">
        <svg viewBox="0 0 100 100"></svg>
        <img src="icons/logo.jpg" alt="">
      </div>
    </div>
    <div class="relogio" aria-live="off">
      <time id="hora-atual"></time>
      <span>${dataExtensa(agora)}</span>
    </div>
    <div class="ponto-hoje">
      <div class="situacao num ${entrada ? "andamento" : f.original ? "concluido" : ""}" data-entrada="${esc(entrada)}">${situacao}</div>
      <dl class="horas-hoje num">${campos}</dl>
      <div class="pausa-hoje">
        ${!f.periodos && temColunaPausa() ? `<div class="escolha-pausa">
          <span>Pausa (min)</span>
          <div class="seg" role="group" aria-label="Pausa">
            <button data-acao="pausa-hoje" data-valor="0" aria-pressed="${!pausa}">0</button>
            <button data-acao="pausa-hoje" data-valor="60" aria-pressed="${!!pausa}">60</button>
          </div>
        </div>` : `<span>${pausa ? `Pausa de ${pausa} min` : "Sem pausa"}</span>`}
        ${f.original ? '<button class="link" data-acao="limpar-hoje">Limpar</button>' : atalhoTurnoAnterior(agora)}
      </div>
      ${proxima < 0 ? '<div class="salvo">Ponto salvo</div>' :
        `<button class="primario" data-acao="marcar">Marcar ${rotulos[proxima % 2]} agora</button>`}
      <button class="link detalhes" data-acao="detalhes">Preencher com detalhes</button>
    </div>
  </section>`;
}

function atualizarRelogio() {
  clearTimeout(timerRelogio);
  if (ui.aba !== "inicio" || document.hidden) return;
  const agora = new Date();
  if ($(".inicio").dataset.data !== chaveData(agora)) return render();
  const minuto = agora.getMinutes();
  const hora = Math.floor((agora.getHours() % 12) * 5 + minuto / 12);
  $(".disco svg").innerHTML = Array.from({ length: 60 }, (_, i) => {
    const classe = i === hora ? "ponteiro" : i <= minuto ? "passou" : "";
    return `<line class="${classe}" x1="50" x2="50" y1="1.2" y2="${i % 5 ? 4 : 5.5}" transform="rotate(${i * 6} 50 50)"/>`;
  }).join("");
  $("#hora-atual").textContent = horaAgora(agora);
  const situacao = $(".situacao");
  const entrada = situacao.dataset.entrada;
  if (entrada) {
    const minutos = minutosDe(horaAgora(agora)) - minutosDe(entrada);
    situacao.textContent = minutos < 0 ? `Início às ${entrada}` : `Em andamento há ${fmtHM(minutos)}`;
  }
  timerRelogio = setTimeout(atualizarRelogio, 60000 - Date.now() % 60000);
}

function escolherPausaHoje(jantar) {
  const agora = new Date();
  const f = pontoDeHoje(agora);
  if (f.data !== $(".inicio").dataset.data) return render();
  if (!f.original) { ui.pausaHoje = { data: f.data, jantar }; return render(); }
  if (f.jantar === jantar && !f.almocoSaida) return;
  Object.assign(f, { jantar, almocoSaida: "", almocoVolta: "" });
  if (gravarRegistro(f)) { avisar(jantar ? "Pausa de 60 min salva" : "Sem pausa"); render(); }
}

// Horário digitado numa caixa da tela Início: grava o ponto de hoje.
// Roda fora do evento "change": ele pode disparar no meio de um redesenho (o campo perde o foco ao sair da tela).
function salvarHoraHoje(id, valor, dataTela) {
  const agora = new Date();
  const f = pontoDeHoje(agora);
  if (f.data !== dataTela) return render();
  valor = valor.trim();
  const par = /^h-p(\d+)-([01])$/.exec(id);
  if (par) {
    if (!f.periodos?.[+par[1]]) return render();
    if (f.periodos[+par[1]][+par[2]] === valor) return;
    f.periodos[+par[1]][+par[2]] = valor;
    Object.assign(f, resumoPeriodos(f.periodos), { jantar: false });
  } else {
    const nome = id === "h-inicio" ? "inicio" : "fim";
    if ((f[nome] || "") === valor) return;
    f[nome] = valor;
  }
  // Excluir só com a tela Início aberta: excluirRegistro decide o dia pela tela atual.
  if (!temHorarioDigitado(f)) return f.original && ui.aba === "inicio" ? excluirRegistro() : render();
  // Redesenha depois que o foco chegar ao próximo campo, para não interromper a digitação.
  const foco = document.activeElement?.id;
  if (gravarRegistro(f)) avisar(f.fim || f.periodos ? "Ponto salvo" : `Início salvo às ${f.inicio}`);
  render();
  if (foco?.startsWith("h-")) $(`#${foco}`)?.focus();
}

function marcarAgora() {
  const agora = new Date();
  const f = pontoDeHoje(agora);
  const campo = proximaBatida(f);
  if (f.data !== $(".inicio").dataset.data || campo < 0) return render();
  const hora = horaAgora(agora);
  if (f.periodos) {
    f.periodos[Math.floor(campo / 2)][campo % 2] = hora;
    Object.assign(f, resumoPeriodos(f.periodos), { jantar: false });
  } else if (campo === 0) f.inicio = hora;
  else f.fim = hora;
  if (gravarRegistro(f)) render();
}

// ---------- Tela: Registrar ----------
// Campo de hora digitado no teclado numérico do celular (em vez do seletor de rolagem).
// O exemplo "–:–" (um traço de cada lado, sem ligadura da fonte) e o cursor do campo vazio são desenhados pelo app, com os dois pontos no centro exato.
const campoHora = (id, valor, rotulo) => `<span class="hora-caixa"><input type="text" id="${id}" class="hora" value="${esc(valor)}"
  inputmode="numeric" pattern="[0-9]*" maxlength="5" placeholder=" " autocomplete="off" enterkeyhint="next" aria-label="${esc(rotulo)}"><span class="hora-exemplo" aria-hidden="true"><span>–</span><span class="dp">:<i class="cursor-falso"></i></span><span>–</span></span></span>`;

const linhaHora = (campo, valor, rotulo) => `<div class="linha">
        <span class="lbl cresce">${rotulo}</span>
        ${campoHora(`f-${campo}`, valor, rotulo)}
        <button class="link" data-acao="agora" data-campo="${campo}">Agora</button>
      </div>`;

// Vários pares (ex.: manhã, tarde e noite): De/Até de cada par, com os nomes da planilha. "Agora" preenche o próximo vazio.
function blocoPeriodos(f) {
  const n = nPares();
  if (!f.periodos || f.periodos.length !== n) f.periodos = periodosDoPonto(f, n);
  const linha = (i) => `<span class="lbl">${esc(rotuloPar(i))}${i === n - 1 ? ' <span class="mais1" id="c-mais1" hidden>+1</span>' : ""}</span>
        ${campoHora(`f-p${i}-de`, f.periodos[i][0], `${rotuloPar(i)}, de`)}
        ${campoHora(`f-p${i}-ate`, f.periodos[i][1], `${rotuloPar(i)}, até`)}`;
  return `<div class="linha">
        <span class="lbl cresce">Horários</span>
        <button class="link" data-acao="agora-periodo">Agora</button>
      </div>
      <div class="periodos">
        <span></span><span class="dica">De</span><span class="dica">Até</span>
        ${Array.from({ length: n }, (_, i) => linha(i)).join("")}
      </div>`;
}

// Sem nenhuma planilha cadastrada: aviso fixo no topo da tela Registrar, com o botão de importar.
const avisoSemPlanilha = () => (clientesComModelo().length ? "" : `<div class="cartao-convite">
      <span class="lbl-forte">Nenhuma planilha cadastrada</span>
      <span class="dica">Importe a planilha de horas do seu cliente para o app montar a tela de ponto e gerar a planilha do mês.</span>
      <button class="primario" data-acao="modelo">Importar planilha</button>
    </div>`);

// Ao abrir o app sem planilha, pede para importar (uma vez por abertura; "Agora não" deixa só o aviso da tela).
const CHAVE_BOAS_VINDAS = "ponto-comau.boas-vindas";
function pedirPlanilhaSeFaltar({ sempre = false } = {}) {
  if (clientesComModelo().length || $("#dialogo").open) return;
  try {
    if (!sempre && sessionStorage.getItem(CHAVE_BOAS_VINDAS)) return;
    sessionStorage.setItem(CHAVE_BOAS_VINDAS, "1");
  } catch { /* sem armazenamento da sessão: pede mesmo assim */ }
  abrirDialogo(`<div class="folha">
      <h2>Bem-vindo ao Ponto Automisa</h2>
      <p class="sub-folha">Para começar, importe a planilha de horas do seu cliente (pode ser de qualquer mês). O app analisa a planilha e monta a tela de ponto igual a ela. Ela fica guardada neste aparelho.</p>
      <div class="pilha">
        <button class="primario" data-acao="modelo">Importar planilha</button>
        <button class="secundario" data-acao="restaurar">Já uso o app: restaurar um backup</button>
        <button class="link mudo" style="width:100%;min-height:44px" data-acao="fechar">Agora não</button>
      </div>
    </div>`);
}

function telaRegistrar() {
  const f = form;
  const pares = modoPares();
  const comPausa = f.jantar || (f.almocoSaida && f.almocoVolta);
  return `${avisoSemPlanilha()}<div class="total">
      <span class="rotulo">Horas trabalhadas</span>
      <span class="grande" id="c-horas">00:00 h</span>
      <span class="rotulo num" id="c-sub">0 min</span>
    </div>
    <div>
      <label class="linha linha-data">
        <span class="lbl">Data</span>
        <span class="valor" id="c-data"></span>
        <input type="date" id="f-data" value="${esc(f.data)}" aria-label="Data">
      </label>
      ${pares ? blocoPeriodos(f) : `${linhaHora("inicio", f.inicio, "Início")}
      <div class="linha">
        <span class="lbl cresce">Fim <span class="mais1" id="c-mais1" hidden>+1</span></span>
        ${campoHora("f-fim", f.fim, "Fim")}
        <button class="link" data-acao="agora" data-campo="fim">Agora</button>
      </div>`}
      ${pares || !temColunaPausa() ? "" : `<div class="linha">
        <span class="lbl">Pausa (min)</span>
        <div class="seg" role="group" aria-label="Pausa">
          <button data-acao="pausa" data-valor="0" aria-pressed="${!comPausa}">0</button>
          <button data-acao="pausa" data-valor="60" aria-pressed="${!!comPausa}">60</button>
        </div>
      </div>`}
      ${listasDe().map((ls) => `<div class="linha empilhada">
        <span class="lbl">${esc(ls.rotulo)}</span>
        ${campoLista(ls, `f-lista-${ls.col}`, f.listas?.[ls.col], ls.rotulo)}
      </div>`).join("")}
      <div class="linha">
        <input id="f-obs" class="nota" value="${esc(f.obs)}" maxlength="120" placeholder="Observação (opcional, vai para a planilha)" aria-label="Observação">
      </div>
    </div>
    <p class="estado">${f.original ? `Editando o registro de ${curta(f.original)}` : "Novo registro"}</p>
    ${f.original ? '<button class="link perigo" data-acao="excluir">Excluir este dia</button>' : ""}`;
}

function lerFormulario() {
  form.data = $("#f-data").value;
  form.obs = $("#f-obs").value.trim();
  form.listas = { ...(form.listas || {}) };
  for (const el of document.querySelectorAll('[id^="f-lista-"]')) if (el.value !== NOVO_ITEM) form.listas[el.dataset.col] = el.value;
  if (modoPares()) {
    form.periodos = Array.from({ length: nPares() }, (_, i) => [$(`#f-p${i}-de`).value, $(`#f-p${i}-ate`).value]);
    Object.assign(form, resumoPeriodos(form.periodos), { jantar: false });
    return;
  }
  form.inicio = $("#f-inicio").value;
  form.fim = $("#f-fim").value;
}

function atualizarCalculo() {
  lerFormulario();
  const min = minutosTrabalhados(form);
  $("#c-horas").textContent = `${fmtHM(min)} h`;
  $("#c-sub").textContent = `${min} min`;
  $("#c-data").textContent = form.data ? dataDe(form.data).toLocaleDateString("pt-BR", { day: "numeric", month: "short", year: "numeric" }) : "—";
  $("#c-mais1").hidden = !viraDia(form);
}

function validar(v) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v.data)) return "Informe a data.";
  const erroHorarios = modoPares() ? validarPeriodos(v.periodos) : validarTurno(v);
  if (erroHorarios) return erroHorarios;
  if (dados.registros[chaveRegistro(v.data, ui.cliente)] && v.data !== v.original) return `Já existe um registro em ${curta(v.data)}. Para alterá-lo, escolha esse dia de novo no calendário ou toque nele em Registros.`;
  const conflito = pontoSobreposto(v);
  if (conflito) return `Este horário se sobrepõe ao ponto da ${nomeCliente(conflito.cliente)} de ${curta(conflito.data)} (${conflito.inicio}–${conflito.fim}).`;
  return "";
}

function validarTurno(v) {
  if (!v.inicio) return "Informe o horário de início.";
  if (!horaOk(v.inicio)) return `Horário de início inválido ("${v.inicio}"). Digite no formato hh:mm, ex.: 14:35.`;
  if (v.fim && !horaOk(v.fim)) return `Horário de fim inválido ("${v.fim}"). Digite no formato hh:mm, ex.: 23:30.`;
  if (v.fim && v.fim === v.inicio) return "Início e fim não podem ser iguais.";
  if (v.fim && v.jantar && minutosTrabalhados({ ...v, jantar: false }) <= 60) return "O turno tem 1h ou menos: use pausa 0 ou corrija os horários.";
  return validarAlmoco(v);
}

// Vários pares: nenhum campo é obrigatório (o vazio não conta). Basta um horário preenchido;
// as batidas precisam seguir em ordem ao longo do turno (pode passar da meia-noite, até 24 h).
function validarPeriodos(periodos) {
  const campo = (i) => `"${i % 2 ? "Até" : "De"}" (${rotuloPar(i >> 1)})`;
  for (let i = 0; i < periodos.length; i++) {
    const [de, ate] = periodos[i];
    if (de && !horaOk(de)) return `Horário ${campo(2 * i)} inválido ("${de}"). Digite no formato hh:mm, ex.: 08:00.`;
    if (ate && !horaOk(ate)) return `Horário ${campo(2 * i + 1)} inválido ("${ate}"). Digite no formato hh:mm, ex.: 12:00.`;
  }
  const b = batidasNGC(periodos);
  if (!b.length) return "Preencha pelo menos um horário.";
  for (let k = 1; k < b.length; k++) {
    // Saída igual à entrada não vale; entre uma saída e a próxima entrada, pode (intervalo zero).
    if (b[k].m < b[k - 1].m || (k % 2 === 1 && b[k].m === b[k - 1].m))
      return `Os horários precisam seguir em ordem: o ${campo(b[k].campo)} (${b[k].h}) está antes ou igual ao ${campo(b[k - 1].campo)} (${b[k - 1].h}).`;
  }
  return "";
}

// Intervalo do turno em minutos absolutos, para comparar pontos de datas diferentes.
function intervaloDoTurno(r) {
  const [a, m, d] = r.data.split("-").map(Number);
  const base = Date.UTC(a, m - 1, d) / 60000;
  let fim = minutosDe(r.fim);
  if (fim < minutosDe(r.inicio)) fim += 1440;
  return [base + minutosDe(r.inicio), base + fim];
}

function pontoSobreposto(v) {
  if (!v.fim) return null;
  const [ini, fim] = intervaloDoTurno(v);
  return Object.values(dados.registros).find((r) => {
    if (r.cliente === ui.cliente || !horaOk(r.inicio) || !horaOk(r.fim)) return false;
    const [a, b] = intervaloDoTurno(r);
    return ini < b && a < fim;
  });
}

function validarAlmoco({ inicio, fim, almocoSaida: saida, almocoVolta: volta }) {
  if (saida && !horaOk(saida)) return `Saída do almoço inválida ("${saida}"). Digite no formato hh:mm, ex.: 12:00.`;
  if (volta && !horaOk(volta)) return `Volta do almoço inválida ("${volta}"). Digite no formato hh:mm, ex.: 13:00.`;
  if (volta && !saida) return "Informe a saída do almoço.";
  if (saida && !volta && fim) return "Informe a volta do almoço.";
  if (!saida || !volta) return "";
  const rel = (h) => (minutosDe(h) - minutosDe(inicio) + 1440) % 1440;
  if (rel(saida) === 0 || rel(volta) <= rel(saida) || (fim && rel(volta) >= rel(fim)))
    return "O almoço precisa ficar dentro do turno: depois do início e antes do fim.";
  return "";
}

// Ao escolher um dia no calendário: se já há ponto salvo nele, abre para editar; se o ponto é de outro
// cliente, avisa e troca para o layout desse cliente. Sem ponto, os campos ficam em branco para um ponto novo.
function escolherData(data) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) { atualizarCalculo(); return; }
  lerFormulario();
  const doDia = (c) => dados.registros[chaveRegistro(data, c)];
  const outros = clientesConhecidos().filter((c) => c !== ui.cliente && doDia(c));
  const cliente = doDia(ui.cliente) ? ui.cliente : outros[0];
  const digitou = !form.original && form.alterado && temHorarioDigitado(form);
  if (!cliente) {
    // Dia sem ponto: ponto novo. O que já foi digitado num ponto novo continua; um ponto aberto para edição sai.
    if (form.original) { form = formNovo(data); render(); } else atualizarCalculo();
    return;
  }
  if (digitou && !confirm(`O dia ${curta(data)} já tem ponto salvo${cliente !== ui.cliente ? ` da ${nomeCliente(cliente)}` : ""}. Abrir esse ponto para editar?\n\nOs horários que você digitou agora serão descartados.`)) {
    // Fica com o que foi digitado, na data escolhida (ao salvar, o app avisa que o dia já tem ponto).
    atualizarCalculo();
    return;
  }
  const anterior = ui.cliente, trocou = cliente !== anterior;
  if (trocou) { ui.cliente = cliente; dados.config.cliente = cliente; salvar(); }
  form = { ...formDe(doDia(cliente)), doCalendario: true };
  render();
  const tambem = clientesConhecidos().filter((c) => c !== cliente && doDia(c)).map((c) => nomeCliente(c));
  if (trocou) {
    // Quem trabalha para dois clientes no mesmo dia pode voltar e lançar o ponto do cliente que estava escolhido.
    const outrosTambem = tambem.filter((n) => n !== nomeCliente(anterior));
    abrirDialogo(`<div class="folha">
        <div class="icone-resultado info"><svg viewBox="0 0 24 24"><path d="M12 11v6M12 7.5h.01"/></svg></div>
        <h2>Ponto da ${esc(nomeCliente(cliente))}</h2>
        <p class="sub-folha" style="color:var(--texto)">O dia ${curta(data)} já tem ponto da ${esc(nomeCliente(cliente))}. O app mudou para o layout da ${esc(nomeCliente(cliente))} e abriu esse ponto para você editar.${outrosTambem.length ? ` Este dia também tem ponto da ${outrosTambem.join(" e da ")}.` : ""}</p>
        <div class="pilha">
          <button class="primario" data-acao="fechar">Entendi</button>
          <button class="secundario" data-acao="novo-no-dia" data-cliente="${esc(anterior)}" data-data="${esc(data)}">Lançar novo ponto da ${esc(nomeCliente(anterior))} neste dia</button>
        </div>
      </div>`);
  } else {
    avisar(`Ponto de ${curta(data)} aberto para editar`);
    if (tambem.length) mostrarInfo("Outro cliente no mesmo dia", `O dia ${curta(data)} também tem ponto da ${tambem.join(" e da ")}. Para vê-lo, escolha o cliente no topo e a data de novo.`);
  }
}

function temHorarioDigitado(f) {
  return [f.inicio, f.fim, f.almocoSaida, f.almocoVolta, ...(f.periodos || []).flat()].some(Boolean);
}

function gravarRegistro(f) {
  const erro = validar(f);
  if (erro) return mostrarErro("Não foi possível salvar", erro);
  const registros = { ...dados.registros };
  if (f.original && f.original !== f.data) delete registros[chaveRegistro(f.original, ui.cliente)];
  const { data, inicio, fim, jantar, almocoSaida, almocoVolta, obs, listas } = f;
  const extra = modoPares() ? { periodos: f.periodos } : {};
  const registro = { data, cliente: ui.cliente, inicio, fim, jantar, almocoSaida, almocoVolta, obs, listas, ...extra };
  registros[chaveRegistro(data, ui.cliente)] = registro;
  if (!salvar({ registros })) return;
  pedirPersistencia();
  return registro;
}

function salvarRegistro() {
  lerFormulario();
  const registro = gravarRegistro(form);
  if (!registro) return;
  const { data, inicio, fim } = registro;
  const editando = form.original && !form.doCalendario;
  avisar(fim ? `${curta(data)} salvo · ${fmtHM(minutosTrabalhados(registro))} h` : `Início salvo às ${inicio}`);
  // O ponto salvo fica em Registros; a tela volta para hoje (preenchida se hoje já tem ponto).
  if (editando) { form = formNovo(); navegar("registros"); } else abrirHoje();
}

function excluirRegistro() {
  const data = ui.aba === "inicio" ? $(".inicio").dataset.data : form.original;
  if (ui.aba === "inicio" && data !== chaveData(new Date())) return render();
  const cliente = variosClientes() ? ` de ${nomeCliente(ui.cliente)}` : "";
  if (!data || !confirm(`Excluir o ponto${cliente} de ${curta(data)}?`)) return;
  const registros = { ...dados.registros };
  delete registros[chaveRegistro(data, ui.cliente)];
  if (!salvar({ registros })) return;
  avisar(`${curta(data)} excluído`);
  form = formNovo();
  render();
}

// ---------- Tela: Registros ----------
function navegacaoMes() {
  const seta = (d) => `<svg viewBox="0 0 24 24"><path d="${d}"/></svg>`;
  return `<div class="nav-mes">
      <button class="icone-btn" data-acao="mes-anterior" aria-label="Mês anterior">${seta("M15 18l-6-6 6-6")}</button>
      <span>${MESES[ui.mes - 1]} de ${ui.ano}</span>
      <button class="icone-btn" data-acao="mes-seguinte" aria-label="Próximo mês">${seta("M9 18l6-6-6-6")}</button>
    </div>`;
}

function telaRegistros() {
  const { ano, mes } = ui;
  const lista = registrosDoMes(dados.registros, ui.cliente, ano, mes);
  const completos = lista.filter((r) => r.inicio && r.fim);
  const minutos = completos.reduce((s, r) => s + minutosTrabalhados(r), 0);

  const itens = lista.map((r) => {
    const d = dataDe(r.data);
    const completo = r.inicio && r.fim;
    const pausa = r.periodos ? textoPeriodos(r) : r.almocoSaida && r.almocoVolta ? `almoço ${r.almocoSaida}–${r.almocoVolta}` : r.jantar ? "pausa 60 min" : "sem pausa";
    const opcao = listasDe().map((ls) => { const v = valorLista(r, ls); return v && v !== padraoLista(ls) ? rotuloOpcao(ls, v) : ""; }).filter(Boolean).join(" · ");
    const meta = [pausa, opcao, r.obs].filter(Boolean).join(" · ");
    return `<li><button class="reg" data-acao="editar" data-data="${esc(r.data)}" aria-label="Editar ${esc(curta(r.data))}">
        <span class="reg-dia"><b>${d.getDate()}</b><small>${SEMANA[d.getDay()]}</small></span>
        <span class="reg-meio">
          <span class="reg-faixa">${esc(r.inicio || "--:--")} – ${esc(r.fim || "--:--")}${viraDia(r) ? ' <span class="mais1">+1</span>' : ""}</span>
          <span class="reg-meta">${completo ? "" : '<span class="sem-fim">sem fim · </span>'}${esc(meta)}</span>
        </span>
        <span class="reg-valor">${completo ? `${fmtHM(minutosTrabalhados(r))} h` : ""}</span>
      </button></li>`;
  }).join("");

  return `${navegacaoMes()}
    <div class="estatisticas">
      <div><span class="rotulo">Dias</span><span class="estat">${completos.length}</span></div>
      <div><span class="rotulo">Horas</span><span class="estat">${fmtHM(minutos)}</span></div>
    </div>
    ${lista.length ? `<div class="linha"><span class="lbl-forte cresce">Comprovante do mês</span><button class="link" data-acao="comprovante">Gerar imagem</button></div>` : ""}
    <div class="linha"><span class="lbl-forte cresce">Conferência por período</span><button class="link" data-acao="periodo">Escolher datas</button></div>
    ${lista.length ? `<ul class="lista">${itens}</ul>`
      : `<div class="vazio"><span>Nenhum registro em ${MESES[mes - 1].toLowerCase()}.</span><button class="link encostado" data-aba="registrar">Registrar um dia</button></div>`}`;
}

function mudarMes(delta) {
  const d = new Date(ui.ano, ui.mes - 1 + delta, 1);
  [ui.ano, ui.mes] = [d.getFullYear(), d.getMonth() + 1];
  render();
}

// ---------- Gastos ----------
let editorGasto;
function abrirGasto(id) {
  const gasto = id && gastosVisiveis().find(g => g.id === id);
  if (id && !gasto) return render();
  const mes = `${ui.ano}-${pad(ui.mes)}`, hoje = chaveData(new Date());
  editorGasto = formularioGasto(gasto, hoje.startsWith(mes) ? hoje : mes + "-01", {
    $, esc, abrirDialogo, avisar,
    voltar(mudou, data) {
      editorGasto = null;
      if (data) [ui.ano, ui.mes] = data.split("-").map(Number);
      if (mudou) { salvar(); pedirPersistencia(); }
      navegar("gastos");
    },
  });
  navegar("gasto");
}

function enviarGastos() {
  return sincronizarGastos(avisar, () => {
    if (ui.aba === "gastos") render();
    if (editorGasto?.id && !editorGasto.bloqueado) {
      const atual = gastosVisiveis().find(g => g.id === editorGasto.id);
      if (atual && travado(atual)) {
        editorGasto.fechar();
        avisar("O painel bloqueou o gasto. Confira a situação na lista.");
      }
    }
    atualizarPainel();
  });
}

// ---------- Gerar planilha ----------
// ---------- Modelo da planilha: importar, analisar e confirmar ----------
// O app analisa qualquer planilha de horas (adaptador) e mostra o que entendeu antes de usar.
let importacao = null;

async function escolherModelo(idTrocar = null) {
  const arq = await escolherArquivo(`.xlsm,.xlsx,${MIME_XLSM},${MIME_XLSX}`);
  if (!arq) return;
  abrirDialogo(`<div class="folha">
      <h2>Analisando a planilha…</h2>
      <p class="sub-folha">${esc(arq.name)}</p>
      <div class="carregando" aria-hidden="true"></div>
    </div>`);
  try {
    conferirTamanho(arq.size);
    const buffer = await arq.arrayBuffer();
    const pl = await lerPlanilha(window.JSZip, buffer);
    const perfil = analisar(pl);
    importacao = { arquivo: arq.name, buffer, pl, perfil, idTrocar };
    mostrarConfirmacao();
  } catch (e) {
    mostrarErro("Não consegui entender esta planilha", `${mensagemDe(e)} Escolha uma planilha de horas com uma linha por dia (dias 1 a 31) e colunas de entrada e saída.`);
  }
}

// Nome sugerido para o cliente: palavra conhecida no nome do arquivo (COMAU, GME, NGC...) ou o nome do arquivo.
function sugestaoNome(arquivo) {
  const base = String(arquivo).replace(/\.[^.]+$/, "");
  const conhecido = base.match(/\b(COMAU|GME|NGC)\b/i) || base.match(/(?:^|[_\- ])([A-Z]{2,}[A-Z0-9]*)(?=[_\- ]|$)/);
  return (conhecido ? conhecido[1] : base.split(/[_\-]/)[0]).toUpperCase().slice(0, 24);
}

function valorCelula(pl, ref) {
  const v = ref ? pl.celulas.get(ref)?.v : null;
  return v === null || v === undefined ? "" : String(v).trim();
}

function mostrarConfirmacao() {
  const { arquivo, pl, perfil, idTrocar } = importacao;
  const nome = idTrocar ? nomeCliente(idTrocar) : sugestaoNome(arquivo);
  const cab = perfil.cabecalhos || {};
  const colunas = Object.keys(cab).sort((a, b) => a.length - b.length || a.localeCompare(b));
  const opcoesCol = (atual, vazio) => `${vazio ? `<option value="" ${!atual ? "selected" : ""}>${vazio}</option>` : ""}${colunas.map((c) =>
    `<option value="${c}" ${c === atual ? "selected" : ""}>${c} · ${esc(cab[c].split(" / ").pop().slice(0, 28))}</option>`).join("")}`;
  const linha = (rotulo, conteudo) => `<div class="linha empilhada"><span class="lbl">${rotulo}</span>${conteudo}</div>`;
  const sel = (id, atual, vazio) => `<select id="${id}" class="opcao">${opcoesCol(atual, vazio)}</select>`;
  const funcionario = valorCelula(pl, perfil.funcionario?.ref).split("/")[0].trim();
  const pares = perfil.pares.map((p, i) => linha(perfil.pares.length > 1 ? `${esc(p.rotulo || `${i + 1}º horário`)}: entrada e saída` : "Início e fim",
    `<div class="duas">${sel(`i-p${i}-e`, p.entrada)}${sel(`i-p${i}-s`, p.saida)}</div>`)).join("");
  const listas = perfil.listas.filter((ls) => ls.opcoes.length || ls.origem);
  const existente = !idTrocar && clientesComModelo().find((c) => nomeCliente(c).toLowerCase() === nome.toLowerCase());
  abrirDialogo(`<div class="folha">
      <h2>Confira a planilha</h2>
      <p class="sub-folha">${esc(arquivo)}<br>Veja se o app entendeu certo. Se algo estiver errado, corrija a coluna.</p>
      ${linha("Nome do cliente", `<input id="i-nome" class="campo-texto" maxlength="24" autocomplete="off" value="${esc(nome)}" aria-label="Nome do cliente">`)}
      <p class="dica" style="margin:4px 0 10px">${existente ? `Já existe a planilha ${esc(nome)}: ela será trocada por esta, e os pontos continuam.` : "Aparece no seletor de cliente, no topo do app."}</p>
      <ul class="resumo-planilha">
        <li><b>Funcionário:</b> ${esc(funcionario || "não encontrado")}</li>
        <li><b>Dias do mês:</b> linhas ${perfil.linhaInicial} a ${perfil.linhaFinal} (coluna ${perfil.colData})</li>
        <li><b>Mês:</b> célula ${esc(perfil.mes?.ref || "—")}${perfil.mes?.ano ? ` · ano em ${perfil.mes.ano}` : ""}</li>
        <li><b>Total do mês:</b> ${perfil.total ? `célula ${perfil.total.ref}` : "não encontrado"}</li>
        ${listas.length ? `<li><b>Listas:</b> ${listas.map((ls) => `${esc(ls.rotulo)} (${ls.opcoes.length} opções)`).join(" · ")}</li>` : ""}
      </ul>
      ${pares}
      ${perfil.pares.length === 1 ? linha("Intervalo", sel("i-pausa", perfil.pausa, "Sem coluna de intervalo")) : ""}
      ${linha("Observação", sel("i-obs", perfil.observacao, "Sem coluna de observação"))}
      <p id="erro-colunas" role="alert" hidden></p>
      ${perfil.pares.length > 1 ? `<div class="linha alta">
        <div class="cresce pilha-v">
          <span class="lbl-forte">Horários vazios com 00:00</span>
          <span class="dica">Nos dias do mês, campo sem horário é gravado como 00:00</span>
        </div>
        <button class="interruptor" data-acao="i-zerar" role="switch" aria-checked="${importacao.zerar ?? /ngc/i.test(nome)}" aria-label="Preencher horários vazios com 00:00"><span></span></button>
      </div>` : ""}
      <div class="pilha" style="margin-top:16px">
        <button class="primario" data-acao="confirmar-modelo">Usar esta planilha</button>
        <button class="secundario" data-acao="fechar">Cancelar</button>
      </div>
    </div>`);
}

// Id do cliente: o antigo (comau, gme, ngc) quando o nome bate e está livre; senão, um id novo.
function idParaNome(nome) {
  const antigo = Object.keys(NOMES_ANTIGOS).find((id) => NOMES_ANTIGOS[id].toLowerCase() === nome.toLowerCase());
  if (antigo && !modelos[antigo]) return antigo;
  let id = semAcento(nome).replace(/[^a-z0-9]+/g, "").slice(0, 16) || "cliente";
  if (id === "comau" || id === "gme" || id === "ngc" || modelos[id]) id = `${id}${Date.now().toString(36).slice(-4)}`;
  return id;
}

function confirmarModelo() {
  if (!importacao) return fecharDialogo();
  const { arquivo, buffer, pl, idTrocar } = importacao;
  let perfil = importacao.perfil;
  const nome = ($("#i-nome").value.trim() || sugestaoNome(arquivo)).toUpperCase();
  // Correções do usuário nas colunas: valem agora e são reaplicadas quando o app reler a planilha.
  // Guarda só o que o usuário mudou (o resto segue o detector, que pode melhorar depois).
  const ajustes = {};
  const pares = perfil.pares.map((_, i) => ({ entrada: $(`#i-p${i}-e`).value, saida: $(`#i-p${i}-s`).value }));
  if (pares.some((x, i) => x.entrada !== perfil.pares[i].entrada || x.saida !== perfil.pares[i].saida)) ajustes.pares = pares;
  if ($("#i-pausa") && ($("#i-pausa").value || null) !== perfil.pausa) ajustes.pausa = $("#i-pausa").value || null;
  if ($("#i-obs") && ($("#i-obs").value || null) !== perfil.observacao) ajustes.observacao = $("#i-obs").value || null;
  try { perfil = aplicarAjustes(perfil, ajustes); }
  catch (e) {
    const erro = $("#erro-colunas");
    erro.textContent = mensagemDe(e);
    erro.hidden = false;
    erro.scrollIntoView({ block: "nearest" });
    return;
  }
  const zerar = $('[data-acao="i-zerar"]')?.getAttribute("aria-checked") === "true";
  const id = idTrocar || clientesComModelo().find((c) => nomeCliente(c).toLowerCase() === nome.toLowerCase()) || idParaNome(nome);
  const anterior = modelos[id];
  const novo = {
    nome, arquivo, importadoEm: new Date().toISOString(), base64: paraBase64(buffer), perfil, ajustes,
    funcionario: valorCelula(pl, perfil.funcionario?.ref).split("/")[0].trim(),
    clienteFinal: valorCelula(pl, perfil.clienteFinal?.ref), local: valorCelula(pl, perfil.local?.ref),
    listas: anterior?.listas || {}, zerarVazios: zerar,
  };
  try { guardarModelo(id, novo); } catch {
    return mostrarErro("Não foi possível salvar o modelo", "O armazenamento do aparelho está cheio ou bloqueado. Libere espaço e tente novamente.");
  }
  importacao = null;
  ui.cliente = id;
  dados.config.cliente = id;
  salvar();
  pedirPersistencia();
  fecharDialogo();
  avisar(`Planilha ${nome} configurada`);
  form = formNovo();
  render();
}

function removerModelo(id) {
  const qtd = Object.values(dados.registros).filter((r) => r.cliente === id).length;
  if (!confirm(`Remover a planilha ${nomeCliente(id)} deste aparelho?${qtd ? ` Os ${qtd} pontos dela continuam salvos e voltam a aparecer se você importar a planilha de novo.` : ""}`)) return;
  try { localStorage.removeItem(chaveModelo(id)); } catch { return mostrarErro("Planilha não removida", "Confira a permissão de armazenamento do aparelho."); }
  delete modelos[id];
  if (ui.cliente === id) {
    ui.cliente = clienteInicial();
    dados.config.cliente = ui.cliente;
    if (!salvar({ alterou: false })) registrarMudancas(dados, modelos);
  } else registrarMudancas(dados, modelos);
  form = formNovo();
  avisar("Planilha removida");
  render();
  pedirPlanilhaSeFaltar({ sempre: true });
}

function avisoConferencia(resultados) {
  const avisos = [];
  if (resultados.some(r => !r.perfil.total)) avisos.push("Total mensal não localizado no modelo. Confira o arquivo antes de enviar.");
  if (resultados.some(r => r.naoCalculadas)) avisos.push("Há fórmulas adicionais que precisam de recálculo no Excel.");
  return avisos.length ? `<p class="dica">${avisos.join(" ")}</p>` : "";
}

async function criarCanvas(fonte) {
  // Garante a fonte do app carregada antes de desenhar (funciona offline: a fonte vem do próprio app).
  try { await Promise.all([400, 600, 700].map((p) => document.fonts.load(fonte(p, 28)))); } catch { /* usa a fonte do sistema */ }
  return document.createElement("canvas");
}

function opcoesExportacao(cliente) {
  return {
    JSZip: window.JSZip, criarCanvas, modelo: modelos[cliente], registros: dados.registros, cliente,
    nomeCliente: nomeCliente(cliente), numeroPares: nPares(cliente), variosClientes: variosClientes(),
    agora: () => new Date(),
  };
}

async function gerar() {
  const { ano, mes } = ui;
  const info = modelos[ui.cliente];
  if (!info?.perfil) {
    return abrirDialogo(`<div class="folha">
        <h2>Escolha o modelo da planilha</h2>
        <p class="sub-folha">Selecione no app Arquivos uma planilha de horas de qualquer mês, do cliente ${esc(nomeCliente(ui.cliente))}. O app analisa a planilha, mostra o que entendeu e ela fica guardada neste aparelho.</p>
        <div class="pilha">
          <button class="primario" data-acao="modelo" data-id="${esc(ui.cliente)}">Escolher planilha modelo</button>
          <button class="secundario" data-acao="fechar">Agora não</button>
        </div>
      </div>`);
  }
  const botao = $('[data-acao="gerar"]');
  botao.disabled = true;
  botao.textContent = "Gerando…";
  try {
    // O comprovante já fica pronto aqui: o iPhone só compartilha arquivos prontos no toque do botão.
    const r = await exportarMes({ ...opcoesExportacao(ui.cliente), ano, mes });
    const { arquivo, comprovante } = r;
    abrirDialogo(`<div class="folha">
        <div class="icone-resultado ok"><svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></div>
        <h2>Planilha gerada</h2>
        ${avisoConferencia([r])}
        <p class="sub-folha">${esc(arquivo.name)}<br>+ comprovante com os ${r.diasRegistrados} dias registrados</p>
        <div class="estatisticas" style="margin-bottom:20px">
          <div><span class="rotulo">Dias</span><span class="estat">${r.dias}</span></div>
          <div><span class="rotulo">Horas</span><span class="estat">${fmtHM(Math.round(r.totalHoras * 60))}</span></div>
            </div>
        <div class="pilha">
          <button class="primario" data-acao="compartilhar-ambos">Salvar planilha + comprovante</button>
          <button class="secundario" data-acao="compartilhar">Só a planilha</button>
          <button class="link mudo" style="width:100%;min-height:44px" data-acao="fechar">Fechar</button>
        </div>
      </div>`);
    $('[data-acao="compartilhar-ambos"]').addEventListener("click", () => entregarArquivos([arquivo, comprovante]));
    $('[data-acao="compartilhar"]').addEventListener("click", () => entregarArquivos([arquivo]));
  } catch (e) {
    mostrarErro("Não foi possível gerar a planilha", mensagemDe(e));
  } finally {
    botao.disabled = false;
    botao.textContent = ROTULO_GERAR;
  }
}

// ---------- Gerar por período (conferência) ----------
// Opcional: a geração normal continua sendo a do mês. Gera só os dias escolhidos (até 31),
// de um cliente só; se o período cruza meses, sai uma planilha para cada mês.
const listaNomes = (nomes) => (nomes.length > 1 ? `${nomes.slice(0, -1).join(", ")} e ${nomes.at(-1)}` : nomes[0]);

function abrirPeriodo() {
  const { ano, mes } = ui;
  const inicioMes = `${ano}-${pad(mes)}-01`;
  const fimMes = `${ano}-${pad(mes)}-${pad(new Date(ano, mes, 0).getDate())}`;
  const hojeChave = chaveData(new Date());
  abrirDialogo(`<div class="folha">
      <h2>Gerar por período</h2>
      <p class="sub-folha">Para conferência: a planilha sai só com os dias escolhidos (até 31) e os outros ficam em branco. A geração do mês continua igual.</p>
      <div class="linha"><span class="lbl cresce">De</span><input type="date" id="p-de" class="campo-data" value="${inicioMes}" aria-label="Data inicial"></div>
      <div class="linha" style="margin-bottom:18px"><span class="lbl cresce">Até</span><input type="date" id="p-ate" class="campo-data" value="${hojeChave >= inicioMes && hojeChave <= fimMes ? hojeChave : fimMes}" aria-label="Data final"></div>
      <div class="pilha">
        <button class="primario" data-acao="gerar-periodo">Gerar planilha do período</button>
        <button class="secundario" data-acao="fechar">Cancelar</button>
      </div>
    </div>`);
}

async function gerarPorPeriodo() {
  const de = $("#p-de").value, ate = $("#p-ate").value;
  if (!de || !ate) return mostrarErro("Período incompleto", "Informe a data inicial e a data final.");
  if (de > ate) return mostrarErro("Período inválido", "A data inicial precisa ser igual ou anterior à data final.");
  const dias = Math.round((dataDe(ate) - dataDe(de)) / 86400000) + 1;
  if (dias > 31) return mostrarErro("Período longo demais", `O período tem ${dias} dias. Escolha no máximo 31 dias, como em uma planilha mensal.`);
  const lista = registrosDoPeriodo(dados.registros, de, ate);
  if (!lista.length) return mostrarErro("Nada para gerar", `Não há pontos entre ${dataBR(de)} e ${dataBR(ate)}.`);
  // Cada cliente tem uma planilha diferente: um período com pontos de mais de um cliente não é gerado.
  const clientes = clientesConhecidos().filter((c) => lista.some((r) => r.cliente === c));
  if (clientes.length > 1)
    return mostrarErro("Mais de um cliente no período", `Entre ${dataBR(de)} e ${dataBR(ate)} há pontos da ${listaNomes(clientes.map((c) => nomeCliente(c)))}. Como cada planilha é diferente, gere cada cliente separadamente: escolha um período que tenha pontos de um cliente só.`);
  const cliente = clientes[0];
  const info = modelos[cliente];
  if (!info?.perfil) return mostrarErro("Modelo não escolhido", `Os pontos do período são da ${nomeCliente(cliente)}, mas o modelo da planilha dela ainda não foi escolhido. Escolha em Ajustes → Planilhas dos clientes.`);
  if (ui.cliente !== cliente) { ui.cliente = cliente; dados.config.cliente = cliente; salvar({ alterou: false }); }

  const botao = $('[data-acao="gerar-periodo"]');
  botao.disabled = true;
  botao.textContent = "Gerando…";
  try {
    const { arquivos, comprovante, conferencias, horas, diasLancados } =
      await exportarPeriodo({ ...opcoesExportacao(cliente), de, ate });
    render();
    const varias = arquivos.length > 1;
    abrirDialogo(`<div class="folha">
        <div class="icone-resultado ok"><svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></div>
        <h2>${varias ? "Planilhas do período geradas" : "Planilha do período gerada"}</h2>
        ${avisoConferencia(conferencias)}
        <p class="sub-folha">${esc(nomeCliente(cliente))} · ${dataBR(de)} a ${dataBR(ate)}<br>${arquivos.map((a) => esc(a.name)).join("<br>")}<br>+ comprovante do período</p>
        <div class="estatisticas" style="margin-bottom:20px">
          <div><span class="rotulo">Dias</span><span class="estat">${diasLancados}</span></div>
          <div><span class="rotulo">Horas</span><span class="estat">${fmtHM(Math.round(horas * 60))}</span></div>
            </div>
        <div class="pilha">
          <button class="primario" data-acao="compartilhar-ambos">Salvar ${varias ? "planilhas" : "planilha"} + comprovante</button>
          <button class="secundario" data-acao="compartilhar">${varias ? "Só as planilhas" : "Só a planilha"}</button>
          <button class="link mudo" style="width:100%;min-height:44px" data-acao="fechar">Fechar</button>
        </div>
      </div>`);
    $('[data-acao="compartilhar-ambos"]').addEventListener("click", () => entregarArquivos([...arquivos, comprovante]));
    $('[data-acao="compartilhar"]').addEventListener("click", () => entregarArquivos(arquivos));
  } catch (e) {
    mostrarErro("Não foi possível gerar a planilha do período", mensagemDe(e));
  } finally {
    if (botao.isConnected) { botao.disabled = false; botao.textContent = "Gerar planilha do período"; }
  }
}

// Abre o "Compartilhar" do iPhone com os arquivos (Salvar em Arquivos, WhatsApp, e-mail...).
// Sem suporte a compartilhar (ex.: computador), baixa os arquivos.
async function entregarArquivos(arquivos) {
  if (navigator.canShare?.({ files: arquivos })) {
    try { await navigator.share({ files: arquivos }); return true; }
    catch (e) { if (e.name === "AbortError") return false; }
  }
  await baixarArquivos(arquivos);
  return true;
}

async function baixarArquivos(arquivos) {
  for (const arquivo of arquivos) {
    const url = URL.createObjectURL(arquivo);
    const a = Object.assign(document.createElement("a"), { href: url, download: arquivo.name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    await new Promise((r) => setTimeout(r, 400));
  }
}

// ---------- Comprovante do mês ----------
async function gerarSoComprovante() {
  const { ano, mes } = ui;
  const botao = $('[data-acao="comprovante"]');
  botao.textContent = "Gerando…";
  try {
    const arquivo = await criarComprovante({ ...opcoesExportacao(ui.cliente), ano, mes });
    const url = URL.createObjectURL(arquivo);
    abrirDialogo(`<div class="folha">
        <h2>Comprovante de ${MESES[mes - 1].toLowerCase()}</h2>
        <p class="sub-folha">${esc(arquivo.name)}</p>
        <div style="max-height:46dvh;overflow-y:auto;border:1px solid var(--borda);border-radius:12px;margin-bottom:18px">
          <img src="${url}" alt="Prévia do comprovante" style="display:block;width:100%">
        </div>
        <div class="pilha">
          <button class="primario" data-acao="compartilhar">Salvar ou compartilhar</button>
          <button class="secundario" data-acao="fechar">Fechar</button>
        </div>
      </div>`);
    $('[data-acao="compartilhar"]').addEventListener("click", () => entregarArquivos([arquivo]));
    $("#dialogo").addEventListener("close", () => URL.revokeObjectURL(url), { once: true });
  } catch (e) {
    mostrarErro("Não foi possível gerar o comprovante", mensagemDe(e));
  } finally {
    botao.textContent = "Gerar imagem";
  }
}

// Modelos guardados antes do adaptador: o app analisa o arquivo guardado uma vez e passa a usar o perfil.
// Os padrões e itens adicionados (centro de custo da COMAU, commessa da GME) vão para a lista certa.
function migrarListas(id, perfil, c = dados.config) {
  const out = {};
  for (const ls of perfil.listas) {
    const rot = semAcento(ls.rotulo);
    if (/centro|projeto/.test(rot) && (id === "comau" || c.centrosExtras?.length) && !out.centro)
      out[ls.col] = { padrao: c.centroPadrao || undefined, extras: (c.centrosExtras || []).map((x) => ({ codigo: x, linha: "" })) };
    if (/commessa|comessa/.test(rot))
      out[ls.col] = { padrao: c.commessaPadrao || undefined, extras: c.commessasExtras || [] };
  }
  return out;
}

// Modelos sem leitura (antigos) ou lidos por um detector mais velho: o app analisa o arquivo guardado de novo
// (alguns instantes) e reaplica as correções de coluna do usuário. Assim toda melhoria vale para as planilhas já importadas.
async function prepararModelos() {
  let mudou = false;
  for (const id of clientesComModelo()) {
    const m = modelos[id];
    if (m.perfil && m.perfil.versao === VERSAO_ADAPTADOR) continue;
    try {
      m.perfil = aplicarAjustes(analisar(await lerPlanilha(window.JSZip, deBase64(m.base64))), m.ajustes);
      m.nome = m.nome || NOMES_ANTIGOS[id] || id.toUpperCase();
      if (m.zerarVazios === undefined) m.zerarVazios = id === "ngc";
      m.listas = m.listas || migrarListas(id, m.perfil);
      guardarModelo(id, m);
      mudou = true;
    } catch { /* sem perfil, a tela usa início, fim e pausa; a planilha pede um modelo novo ao gerar */ }
  }
  return mudou;
}

function escolherArquivo(aceita) {
  return new Promise((resolve) => {
    const input = $("#arquivo");
    input.value = "";
    input.accept = aceita;
    input.onchange = () => resolve(input.files[0] || null);
    input.click();
  });
}

// ---------- Aviso de privacidade (LGPD) ----------
// Texto genérico: o nome da empresa e o contato ficam com o responsável, nunca no código público.
const AVISO_PRIVACIDADE = `
  <h3>Sem conexão com o painel</h3>
  <p>Seus pontos, planilhas, gastos, notas e backups ficam só neste aparelho. O app não envia nada para a internet.</p>
  <h3>Ao conectar ao painel da empresa</h3>
  <p><b>O que é enviado:</b> a data, os horários, as pausas, as observações e as opções de cada ponto, e os modelos de planilha importados neste aparelho (com os dados que já estiverem neles, como nome, função e cliente).</p>
  <p>Os gastos lançados e as fotos e PDFs das notas também vão para o painel, para conferência e reembolso.</p>
  <p><b>Para quê:</b> para a empresa que forneceu a sua chave conferir suas horas e gerar suas planilhas e comprovantes.</p>
  <p><b>Quem trata os dados:</b> a empresa que forneceu a chave é a responsável (controladora). Os dados ficam guardados em servidor no Brasil, contratado por ela. Só os administradores do painel, com senha e código de verificação, têm acesso. O painel só lê os pontos: quem altera é você, pelo app.</p>
  <p><b>Por quanto tempo:</b> enquanto você estiver conectado e, depois, pelo prazo que a empresa precisar guardar os registros de jornada pela lei.</p>
  <p><b>Seus direitos:</b> você pode pedir à empresa acesso, correção ou exclusão dos seus dados e informações sobre o uso deles. Fale com o seu responsável.</p>
  <p><b>Para parar:</b> toque em <i>Desconectar deste celular</i>, em Ajustes. Os envios param na hora, e o que já foi enviado continua com a empresa.</p>`;

function abrirPrivacidade() {
  abrirDialogo(`<div class="folha aviso-privacidade">
    <h2>Aviso de privacidade</h2>
    ${AVISO_PRIVACIDADE}
    <div class="pilha"><button type="button" class="secundario" data-acao="fechar">Fechar</button></div>
  </div>`);
}

// ---------- Ajustes: painel da empresa ----------
function secaoPainel() {
  const { conectado, nome, ultimo_envio, pendentes: pontos, enviando, mensagem } = estadoPainel();
  const pendentes = pontos + pendenciasGastos();
  if (!conectado) return `<div class="linha empilhada">
    <span class="lbl">${esc(mensagem || "Envie seus pontos automaticamente para o painel da empresa. Peça a sua chave ao responsável.")}</span>
    <button class="link" data-acao="conectar-painel">${mensagem ? "Conectar com nova chave" : "Conectar ao painel"}</button>
  </div>
  <button class="link" data-acao="privacidade">Aviso de privacidade</button>`;
  const ultimo = ultimo_envio ? "Último envio: " + new Date(ultimo_envio).toLocaleString("pt-BR") : "Nenhum envio ainda";
  return `<div class="linha alta">
    <div class="cresce pilha-v">
      <span class="lbl-forte">Conectado como ${esc(nome)}</span>
      <span class="dica">${ultimo}</span>
      ${pendentes ? `<span class="dica">${pendentes === 1 ? "1 alteração" : pendentes + " alterações"} aguardando envio</span>` : ""}
      ${mensagem ? `<span class="dica" style="color:var(--perigo)">${esc(mensagem)}</span>` : ""}
    </div>
    <button class="link" data-acao="enviar-painel" ${enviando ? "disabled" : ""}>${enviando ? "Enviando…" : "Enviar agora"}</button>
  </div>
  <button class="link" data-acao="privacidade">Aviso de privacidade</button>
  <button class="link perigo" data-acao="desconectar-painel">Desconectar deste celular</button>`;
}

function atualizarPainel() {
  const el = $("#painel-empresa");
  if (el) el.innerHTML = secaoPainel();
}

function abrirConexao() {
  abrirDialogo(`<form class="folha" id="conexao-painel">
    <h2>Conectar ao painel</h2>
    <p class="sub-folha">Ao conectar, seus pontos, modelos de planilha, gastos e notas (fotos e PDFs) passam a ser enviados ao painel da empresa. Seus dados continuam também neste aparelho.</p>
    <details class="aviso-privacidade"><summary>Ler o aviso de privacidade completo</summary>${AVISO_PRIVACIDADE}</details>
    <label class="lbl-forte" for="chave-painel">Chave do painel</label>
    <input class="campo-texto" id="chave-painel" autocapitalize="characters" autocomplete="off" spellcheck="false" autocorrect="off" required>
    <label class="linha"><input type="checkbox" required><span class="lbl cresce">Li o aviso de privacidade e autorizo o envio ao painel.</span></label>
    <p class="dica" role="alert" style="color:var(--perigo)"></p>
    <div class="pilha">
      <button type="submit" class="primario">Conectar ao painel</button>
      <button type="button" class="secundario" data-acao="fechar">Cancelar</button>
    </div>
  </form>`);
  const formulario = $("#conexao-painel"), campo = $("#chave-painel");
  const controle = new AbortController();
  $("#dialogo").addEventListener("close", () => {
    campo.value = "";
    controle.abort();
  }, { once: true });
  formulario.onsubmit = async (e) => {
    e.preventDefault();
    const botao = formulario.querySelector("button"), erro = formulario.querySelector("[role=alert]");
    if (botao.disabled) return;
    botao.disabled = true;
    botao.textContent = "Conectando…";
    erro.textContent = "";
    try {
      const pedido = conectar(campo.value, dados, modelos, controle.signal);
      campo.value = "";
      await pedido;
      fecharDialogo();
      avisar("Conectado ao painel");
      enviarGastos();
    } catch (e) {
      erro.textContent = e instanceof DOMException ? "Confira a permissão de armazenamento do aparelho." : e.message;
      botao.disabled = false;
      botao.textContent = "Conectar ao painel";
    }
  };
}

function desconectarPainel() {
  if (!confirm("Desconectar deste celular e parar os envios ao painel? Os pontos e as planilhas continuarão neste aparelho.")) return;
  try { desconectar(); }
  catch { mostrarErro("Não foi possível apagar a conexão", "Confira a permissão de armazenamento do aparelho."); }
}

async function enviarAgora() {
  registrarMudancas(dados, modelos);
  await Promise.all([enviarFila(), enviarGastos()]);
  const estado = estadoPainel();
  if (estado.conectado && !estado.pendentes && pendenciasGastos() === 0 && !gastosVisiveis().some(g => g.invalido || g.trava))
    avisar("Tudo enviado ao painel");
}

// ---------- Tela: Ajustes ----------
function telaAjustes() {
  const c = dados.config;
  const tema = temaEscolhido();
  const opcaoTema = (v, rotulo) => `<button data-acao="tema" data-valor="${v}" aria-pressed="${tema === v}">${rotulo}</button>`;
  const ultimo = c.ultimoBackup ? new Date(c.ultimoBackup).toLocaleDateString("pt-BR") : "nunca";
  const linhaModelo = (id) => {
    const m = modelos[id];
    return `<div class="linha alta">
      <div class="cresce pilha-v">
        <span class="lbl-forte">${esc(nomeCliente(id))}</span>
        <span class="dica reticencias">${esc(m.arquivo)}</span>
      </div>
      <button class="link" data-acao="modelo" data-id="${esc(id)}">Trocar</button>
      <button class="link perigo" data-acao="remover-modelo" data-id="${esc(id)}">Remover</button>
    </div>`;
  };
  const m = modelos[ui.cliente];
  const titulo = `Novos registros${variosClientes() ? ` · ${esc(nomeCliente(ui.cliente))}` : ""}`;
  const padroes = [
    ...listasDe().map((ls) => `<div class="linha empilhada">
      <span class="lbl-forte">${esc(ls.rotulo)} padrão</span>
      ${campoLista(ls, `a-lista-${ls.col}`, padraoLista(ls), `${ls.rotulo} padrão`)}
    </div>`),
    !modoPares() && temColunaPausa() ? `<div class="linha alta">
      <div class="cresce pilha-v">
        <span class="lbl-forte">Pausa de 60 min por padrão</span>
        <span class="dica">Desmarque se costuma não fazer pausa</span>
      </div>
      <button class="interruptor" data-acao="pausa-padrao" role="switch" aria-checked="${c.jantarPadrao}" aria-label="Pausa de 60 minutos por padrão"><span></span></button>
    </div>` : "",
    modoPares() && m ? `<div class="linha alta">
      <div class="cresce pilha-v">
        <span class="lbl-forte">Horários vazios com 00:00</span>
        <span class="dica">Na planilha, campo sem horário é gravado como 00:00</span>
      </div>
      <button class="interruptor" data-acao="zerar-vazios" role="switch" aria-checked="${!!m.zerarVazios}" aria-label="Preencher horários vazios com 00:00"><span></span></button>
    </div>` : "",
  ].join("");
  return `<h2 class="secao">Aparência</h2>
    <div class="linha">
      <span class="lbl-forte">Tema</span>
      <div class="seg" role="group" aria-label="Tema">${opcaoTema("auto", "Auto")}${opcaoTema("light", "Claro")}${opcaoTema("dark", "Escuro")}</div>
    </div>

    ${padroes ? `<h2 class="secao">${titulo}</h2>${padroes}` : ""}
    ${listasDe().map(secaoLista).join("")}

    <h2 class="secao">Planilhas dos clientes</h2>
    ${clientesComModelo().map(linhaModelo).join("")}
    <div class="linha">
      <span class="lbl-forte cresce">${clientesComModelo().length ? "Adicionar planilha de outro cliente" : "Escolher a planilha modelo"}</span>
      <button class="link" data-acao="modelo">Escolher</button>
    </div>
    <p class="dica" style="margin:10px 0 0">Qualquer planilha de horas já feita serve: o app analisa e mostra o que entendeu antes de usar.</p>

    <h2 class="secao">Painel da empresa</h2>
    <div id="painel-empresa" aria-live="polite">${secaoPainel()}</div>

    <h2 class="secao">Backup</h2>
    <div class="linha alta">
      <div class="cresce pilha-v">
        <span class="lbl-forte">Último backup</span>
        <span class="dica">${ultimo} · inclui registros, ajustes e modelos</span>
      </div>
      <button class="link" data-acao="backup">Fazer agora</button>
    </div>
    <div class="linha alta">
      <div class="cresce pilha-v">
        <span class="lbl-forte">Lembrete a cada 24h</span>
        <span class="dica">Avisa quando houver alterações sem backup</span>
      </div>
      <button class="interruptor" data-acao="lembrete-backup" role="switch" aria-checked="${c.lembreteBackup === true}" aria-label="Lembrete de backup a cada 24 horas"><span></span></button>
    </div>
    ${temPastaNoAparelho ? `<div class="linha alta">
      <div class="cresce pilha-v">
        <span class="lbl-forte">Pasta do backup</span>
        <span class="dica reticencias">${esc(descricaoPasta())}</span>
      </div>
      <button class="link" data-acao="backup-trocar-pasta">Escolher</button>
    </div>` : ""}
    <div class="linha">
      <span class="lbl-forte cresce">Restaurar de um backup</span>
      <button class="link" data-acao="restaurar">Restaurar</button>
    </div>
    <p class="dica" style="margin:10px 0 0">${dicaBackup()} Inclui pontos, modelos e gastos, sem fotos ou PDFs das notas. Guarde em local privado.</p>
    <p class="estado" style="text-align:center;margin-top:28px">Ponto Automisa${versaoApp ? ` · versão ${versaoApp}` : ""} · ${Object.keys(dados.registros).length} dias registrados</p>`;
}

// ---------- Itens adicionados à mão nas listas (centro de custo, commessa...) ----------
// Ficam no modelo do cliente (e no backup), valem para todos os meses e entram na lista da planilha gerada.
function secaoLista(ls) {
  const extras = confLista(ls, modelos[ui.cliente]).extras || [];
  const linhas = extras.map((item) => `<div class="linha"><span class="lbl cresce">${esc(rotuloOpcao(ls, item.codigo))}</span>
      <button class="link perigo" data-acao="remover-item" data-col="${ls.col}" data-valor="${esc(item.codigo)}">Remover</button></div>`).join("");
  return `<h2 class="secao">${esc(ls.rotulo)}</h2>
    ${linhas}
    <div class="linha alta">
      <div class="cresce pilha-v">
        <span class="lbl-forte">Adicionar ${esc(ls.rotulo.toLowerCase())}</span>
        <span class="dica">${ls.opcoes.length} da planilha${extras.length ? ` · ${extras.length} adicionado${extras.length > 1 ? "s" : ""} aqui` : ""}</span>
      </div>
      <button class="link" data-acao="novo-item" data-col="${ls.col}">Adicionar</button>
    </div>`;
}

const listaPorCol = (col) => listasDe().find((ls) => ls.col === col);

// destino: id do campo de seleção que pediu o item novo (ele passa a mostrar o item criado).
function abrirNovoItem(col, destino = "") {
  const ls = listaPorCol(col);
  if (!ls) return;
  abrirDialogo(`<div class="folha">
      <h2>Adicionar ${esc(ls.rotulo.toLowerCase())}</h2>
      <p class="sub-folha">Fica salvo neste aparelho e aparece na lista da ${esc(nomeCliente(ui.cliente))}.${ls.origem ? " Na planilha gerada, entra também na lista da própria planilha." : ""}</p>
      <input id="n-codigo" class="campo-texto" maxlength="40" autocomplete="off" placeholder="${esc(ls.rotulo)}" aria-label="${esc(ls.rotulo)}">
      ${ls.origem?.descricao ? `<input id="n-linha" class="campo-texto" maxlength="30" autocomplete="off" placeholder="Descrição (opcional)" aria-label="Descrição">` : ""}
      <div class="pilha" style="margin-top:18px">
        <button class="primario" data-acao="salvar-item" data-col="${col}" data-destino="${esc(destino)}">Adicionar</button>
        <button class="secundario" data-acao="fechar">Cancelar</button>
      </div>
    </div>`);
}

function salvarItem(col, destino) {
  const ls = listaPorCol(col), m = modelos[ui.cliente];
  if (!ls || !m) return fecharDialogo();
  const novo = $("#n-codigo").value.trim().replace(/\s+/g, " ").toUpperCase();
  const linha = ($("#n-linha")?.value || "").trim().toUpperCase();
  if (!novo) return mostrarErro("Campo vazio", `Digite o ${ls.rotulo.toLowerCase()}.`);
  if (opcoesLista(ls).some((x) => x.codigo.trim().toUpperCase() === novo)) return mostrarErro("Item repetido", `"${novo}" já está na lista.`);
  m.listas = m.listas || {};
  m.listas[col] = { ...(m.listas[col] || {}), extras: [...(m.listas[col]?.extras || []), { codigo: novo, linha }] };
  try { guardarModelo(ui.cliente, m); } catch { return mostrarErro("Não foi possível salvar", "O armazenamento do aparelho está cheio ou bloqueado."); }
  fecharDialogo();
  avisar(`${ls.rotulo} adicionado`);
  // Já deixa o item novo escolhido no campo que pediu (o resto do que foi digitado continua).
  if (destino.startsWith("f-") && ui.aba === "registrar") {
    lerFormulario();
    form.listas = { ...(form.listas || {}), [col]: novo };
    form.alterado = true;
    render();
  } else {
    render();
    const campo = destino && $(`#${destino}`);
    if (campo) { campo.value = novo; campo.dataset.atual = novo; }
  }
}

function removerItem(col, valor) {
  const ls = listaPorCol(col), m = modelos[ui.cliente];
  if (!ls || !m) return;
  if (!confirm(`Remover "${rotuloOpcao(ls, valor)}" da lista? Os pontos que já usam continuam com ele.`)) return;
  m.listas[col].extras = (m.listas[col].extras || []).filter((x) => x.codigo !== valor);
  try { guardarModelo(ui.cliente, m); avisar("Removido da lista"); render(); } catch { /* segue */ }
}

// Padrões das listas em Ajustes: salvam sozinhos ao escolher.
function salvarAjustes(el) {
  const m = modelos[ui.cliente];
  if (!m) return false;
  m.listas = m.listas || {};
  m.listas[el.dataset.col] = { ...(m.listas[el.dataset.col] || {}), padrao: el.value };
  try { guardarModelo(ui.cliente, m); return true; } catch { return false; }
}

async function fazerBackup({ trocarPasta = false } = {}) {
  fecharDialogo();
  // O arquivo de backup vai para onde você escolher.
  // Nome fixo: na mesma pasta, o arquivo novo substitui o anterior.
  let conteudo;
  try { conteudo = gerarBackup(dados, modelos, lerGastos()); }
  catch { return mostrarErro("Backup interrompido", "Não foi possível ler os dados locais dos gastos."); }
  const arquivo = new File([conteudo], ARQUIVO_BACKUP, { type: "application/json" });
  let ok = true;
  let falhaNaPasta = false;
  if (trocarPasta || usaPasta()) {
    try { ok = await gravarNaPasta(arquivo, trocarPasta); }
    catch (e) {
      if (e.name === "AbortError") return;
      // Sem gravar na pasta, o backup não se perde: baixa o arquivo e deixa de insistir nessa pasta.
      falhaNaPasta = true;
      dados.config.pastaFalhou = true;
      dados.config.pastaBackup = null;
      await guardarPasta(null);
      await baixarArquivos([arquivo]);
    }
  } else if (ehAndroid) {
    await baixarArquivos([arquivo]);
  } else {
    ok = await entregarArquivos([arquivo]);
  }
  if (!ok) return;
  dados.config.ultimoBackup = new Date().toISOString();
  salvar({ alterou: false });
  render();
  if (falhaNaPasta) mostrarErro("Backup salvo em Downloads", "Não foi possível gravar na pasta escolhida. Para tentar outra pasta, vá em Ajustes, Pasta do backup.");
  else avisar("Backup criado");
}

// ---------- Pasta do backup (Android) ----------
const usaPasta = () => temPastaNoAparelho && !dados.config.pastaFalhou;
const lugarDoBackup = () => (ehAndroid && !usaPasta() ? "em Downloads" : `na pasta ${PASTA_BACKUP}`);

function descricaoPasta() {
  const nome = dados.config.pastaBackup;
  if (!nome) return dados.config.pastaFalhou ? "Downloads" : "Nenhuma escolhida";
  return nome === PASTA_BACKUP ? PASTA_BACKUP : `${PASTA_BACKUP}, dentro de ${nome}`;
}

function dicaBackup() {
  if (usaPasta()) return `O arquivo novo substitui o anterior na pasta ${PASTA_BACKUP}.`;
  if (ehAndroid) return "O arquivo vai para Downloads. O aparelho pode criar cópias numeradas: ao restaurar, use a mais recente.";
  return `O arquivo tem sempre o mesmo nome. Salve na pasta ${PASTA_BACKUP} e confirme a substituição do anterior.`;
}

// O acesso à pasta fica guardado no próprio navegador, e não vai no arquivo de backup.
function abrirBancoPasta() {
  return new Promise((ok, erro) => {
    const pedido = indexedDB.open("ponto-comau.backup", 1);
    pedido.onupgradeneeded = () => pedido.result.createObjectStore("pasta");
    pedido.onsuccess = () => ok(pedido.result);
    pedido.onerror = () => erro(pedido.error);
  });
}
async function lerPastaGuardada() {
  try {
    const banco = await abrirBancoPasta();
    return await new Promise((ok, erro) => {
      const pedido = banco.transaction("pasta").objectStore("pasta").get("backup");
      pedido.onsuccess = () => ok(pedido.result || null);
      pedido.onerror = () => erro(pedido.error);
    });
  } catch { return null; }
}
async function guardarPasta(pasta) {
  try {
    const banco = await abrirBancoPasta();
    await new Promise((ok, erro) => {
      const tx = banco.transaction("pasta", "readwrite");
      if (pasta) tx.objectStore("pasta").put(pasta, "backup"); else tx.objectStore("pasta").delete("backup");
      tx.oncomplete = ok;
      tx.onerror = () => erro(tx.error);
    });
  } catch { /* sem guardar, o app pergunta a pasta de novo no próximo backup */ }
}

// Retorna false se o usuário negar o acesso. Erros seguem para quem chamou.
async function gravarNaPasta(arquivo, trocarPasta) {
  const modo = { mode: "readwrite" };
  let pasta = trocarPasta ? null : await lerPastaGuardada();
  if (pasta) {
    if ((await pasta.queryPermission(modo)) !== "granted" && (await pasta.requestPermission(modo)) !== "granted") return false;
  } else {
    pasta = await window.showDirectoryPicker(modo);
  }
  const destino = pasta.name === PASTA_BACKUP ? pasta : await pasta.getDirectoryHandle(PASTA_BACKUP, { create: true });
  const item = await destino.getFileHandle(ARQUIVO_BACKUP, { create: true });
  const escrita = await item.createWritable();
  await escrita.write(arquivo);
  await escrita.close();
  // Confere o que foi gravado, porque este arquivo substitui o único backup anterior.
  if ((await item.getFile()).size !== arquivo.size) throw new Error("Arquivo gravado incompleto");
  await guardarPasta(pasta);
  dados.config.pastaBackup = pasta.name;
  dados.config.pastaFalhou = false;
  return true;
}

// ---------- Lembrete de backup ----------
// O navegador não grava sozinho nos arquivos do aparelho: o app avisa e o usuário confirma com um toque.
let backupAdiadoAte = 0;

function estadoBackup() {
  const c = dados.config;
  if (ui.aba === "gasto") return null;
  if (!Object.keys(dados.registros).length && !gastosVisiveis().length) return null;
  if (c.lembreteBackup === null) return "convite";
  if (!c.lembreteBackup || Date.now() < backupAdiadoAte) return null;
  const ultimo = Date.parse(c.ultimoBackup) || 0;
  if (!ultimo) return "pendente";
  return Date.now() - ultimo >= INTERVALO_BACKUP && (Date.parse(c.alteradoEm) || 0) > ultimo ? "pendente" : null;
}

function atualizarFaixaBackup() {
  const faixa = $("#faixa-backup");
  const estado = estadoBackup();
  faixa.hidden = !estado;
  if (!estado) { faixa.innerHTML = ""; return; }
  const ultimo = dados.config.ultimoBackup;
  const [titulo, texto, recusar, aceitar] = estado === "convite"
    ? ["Ativar backup automático?", `A cada 24h o app lembra de salvar os dados ${lugarDoBackup()}. As notas ficam fora do backup.`, ["backup-recusar", "Agora não"], ["backup-ativar", "Ativar"]]
    : ["Há alterações sem backup", ultimo ? `Último backup em ${new Date(ultimo).toLocaleDateString("pt-BR")}.` : "Nenhum backup feito ainda.", ["backup-adiar", "Depois"], ["backup-lembrete", "Fazer backup"]];
  faixa.innerHTML = `<div class="pilha-v">
      <span class="lbl-forte">${titulo}</span>
      <span class="dica">${texto}</span>
    </div>
    <div class="faixa-botoes">
      <button class="link mudo" data-acao="${recusar[0]}">${recusar[1]}</button>
      <button class="link" data-acao="${aceitar[0]}">${aceitar[1]}</button>
    </div>`;
}

// O primeiro backup explica como criar a pasta, e oferece restaurar antes de substituir um backup antigo.
function guiaBackup() {
  const passos = usaPasta()
    ? `<li>Toque em <b>Fazer o backup</b> e crie ou escolha uma pasta do aparelho.</li>
        <li>Permita o acesso à pasta. Se ela não se chamar <b>${PASTA_BACKUP}</b>, o app cria essa pasta dentro dela.</li>
        <li>Nas próximas vezes, um toque substitui o arquivo.</li>`
    : ehAndroid
      ? `<li>Toque em <b>Fazer o backup</b>. O arquivo vai para <b>Downloads</b>.</li>
        <li>O aparelho pode criar cópias numeradas. Ao restaurar, use a mais recente.</li>`
      : `<li>Toque em <b>Fazer o backup</b> e depois em <b>Salvar em Arquivos</b>.</li>
        <li>Escolha <b>No Meu iPhone</b> e crie a pasta <b>${PASTA_BACKUP}</b>.</li>
        <li>Toque em <b>Salvar</b>. Nas próximas vezes, use a mesma pasta e confirme a substituição.</li>`;
  const aviso = usaPasta() || !ehAndroid ? "Cada backup substitui o anterior. Aparelho novo ou sem dados? Restaure antes." : "Aparelho novo ou sem dados? Restaure antes de fazer um novo backup.";
  abrirDialogo(`<div class="folha">
      <h2>Primeiro backup</h2>
      <p class="sub-folha">O backup inclui os gastos. Para guardar também as fotos e os PDFs das notas, exporte o mês em Gastos.</p>
      <ol class="passos">${passos}</ol>
      <p class="sub-folha">${aviso}</p>
      <div class="pilha">
        <button class="primario" data-acao="backup-guia">Fazer o backup</button>
        <button class="secundario" data-acao="restaurar">Restaurar um backup</button>
        <button class="link mudo" style="width:100%;min-height:44px" data-acao="fechar">Agora não</button>
      </div>
    </div>`);
}

const precisaGuia = () => !dados.config.ultimoBackup || (usaPasta() && !dados.config.pastaBackup);

function definirLembreteBackup(ativo) {
  dados.config.lembreteBackup = ativo;
  salvar({ alterou: false });
  render();
  if (ativo && precisaGuia()) guiaBackup();
}

async function restaurarBackup() {
  let novos, proximo, qtd, adicionados = 0;
  try {
    const arq = await escolherArquivo(".json,application/json");
    if (!arq) return;
    if (arq.size > MAX_BACKUP) throw new ErroBackup("O backup excede o limite de 16 MB.");
    const backup = validarBackup(JSON.parse(await arq.text()), validarTurno, validarPeriodos);
    const registros = normalizarRegistros(backup.pontos);
    qtd = backup.pontos.length;
    if (Object.keys(registros).length !== qtd) throw new ErroBackup("Há pontos repetidos para a mesma data e cliente.");
    const config = { ...PADRAO.config, ...backup.config, ultimoBackup: backup.data, alteradoEm: backup.data };
    proximo = { registros, config };
    novos = backup.modelos;
    const quando = backup.data ? " de " + new Date(backup.data).toLocaleDateString("pt-BR") : "";
    if (!confirm(`Restaurar ${qtd} registros, ${backup.gastos.length} gastos e ${Object.keys(novos).length} modelos do backup${quando}? Os pontos e ajustes atuais serão substituídos. Gastos existentes e modelos de outros clientes serão mantidos. As notas não estão no backup.`)) return;
    for (const [id, m] of Object.entries(novos)) {
      // O perfil do JSON não é confiável, mesmo quando a versão coincide.
      try {
        let perfil = analisar(await lerPlanilha(window.JSZip, deBase64(m.base64)));
        if (m.ajustes.pares && m.ajustes.pares.length !== perfil.pares.length) throw new Error();
        const permitidas = new Set([...Object.keys(perfil.cabecalhos), ...perfil.pares.flatMap(p => [p.entrada, p.saida]), perfil.pausa, perfil.observacao]);
        perfil = aplicarAjustes(perfil, m.ajustes);
        m.perfil = perfil;
        const cols = perfil.pares.flatMap(p => [p.entrada, p.saida]).concat(perfil.pausa, perfil.observacao).filter(Boolean);
        if (cols.some(c => !permitidas.has(c)) || new Set(cols).size !== cols.length) throw new Error();
        m.nome ||= NOMES_ANTIGOS[id] || id.toUpperCase();
        m.arquivo ||= m.nome + ".xlsx";
        m.listas ||= migrarListas(id, perfil, config);
      } catch {
        throw new ErroBackup(`Não foi possível conferir o modelo de ${id}. Nenhum dado foi alterado.`);
      }
    }
    const entradas = Object.entries(novos).map(([id, m]) => [chaveModelo(id), JSON.stringify(m)]);
    if (backup.gastos.length) {
      const atuais = lerGastos(), todos = mesclarGastos(atuais, backup.gastos);
      adicionados = todos.length - atuais.length;
      if (adicionados) entradas.push([CHAVE_GASTOS, JSON.stringify(todos)]);
    }
    entradas.push([CHAVE, JSON.stringify(proximo)]);
    gravarRestauracao(localStorage, entradas);
  } catch (e) {
    return mostrarErro("Restauração interrompida", e instanceof ErroBackup ? e.message :
      e instanceof SyntaxError ? "O arquivo não contém JSON válido." : "Confira o arquivo e a permissão de armazenamento do aparelho.");
  }
  dados = proximo;
  modelos = { ...modelos, ...novos };
  registrarMudancas(dados, modelos);
  ui.cliente = clienteInicial();
  form = formNovo();
  render();
  avisar(`${qtd} registros restaurados · ${adicionados} gastos adicionados`);
  enviarGastos();
}

// ---------- Diálogos e avisos ----------
function abrirDialogo(html) {
  const d = $("#dialogo");
  d.innerHTML = html;
  // Foca o título, e não o primeiro campo, para o iPhone não abrir teclado/calendário sozinho.
  // O autofocus vale já na abertura: sem ele, o showModal foca o primeiro campo antes de nós.
  const titulo = d.querySelector("h2");
  if (titulo) { titulo.tabIndex = -1; titulo.autofocus = true; }
  if (!d.open) d.showModal();
  if (titulo) titulo.focus({ preventScroll: true });
}
function fecharDialogo() { $("#dialogo").close(); }

function mostrarErro(titulo, mensagem) {
  abrirDialogo(`<div class="folha">
      <div class="icone-resultado falha"><svg viewBox="0 0 24 24"><path d="M12 8v5M12 16.5h.01"/></svg></div>
      <h2>${esc(titulo)}</h2>
      <p class="sub-folha" style="color:var(--texto)">${esc(mensagem)}</p>
      <button class="primario" data-acao="fechar">Entendi</button>
    </div>`);
}

// Aviso informativo (não é erro): mesmo formato, com ícone de informação.
function mostrarInfo(titulo, mensagem) {
  abrirDialogo(`<div class="folha">
      <div class="icone-resultado info"><svg viewBox="0 0 24 24"><path d="M12 11v6M12 7.5h.01"/></svg></div>
      <h2>${esc(titulo)}</h2>
      <p class="sub-folha" style="color:var(--texto)">${esc(mensagem)}</p>
      <button class="primario" data-acao="fechar">Entendi</button>
    </div>`);
}

const mensagemDe = (e) => (e instanceof ErroAdaptador || e instanceof ErroGeracao ? e.message : `Erro inesperado: ${e.message || e}`);

let avisoTimer;
function avisar(texto) {
  const el = $("#aviso");
  el.textContent = texto;
  el.classList.add("visivel");
  clearTimeout(avisoTimer);
  avisoTimer = setTimeout(() => el.classList.remove("visivel"), 2000);
}

// ---------- Eventos ----------
document.addEventListener("click", (e) => {
  const alvo = e.target.closest("[data-acao], [data-aba]");
  if (!alvo) return;
  if (alvo.dataset.aba) return navegar(alvo.dataset.aba);
  const acoes = {
    marcar: marcarAgora,
    "limpar-hoje": excluirRegistro,
    "pausa-hoje": () => escolherPausaHoje(alvo.dataset.valor === "60"),
    detalhes: () => navegar("registrar", { outrosClientes: false }),
    agora: () => { $(`#f-${alvo.dataset.campo}`).value = horaAgora(); form.alterado = true; atualizarCalculo(); },
    "agora-periodo": () => {
      const vazio = [...document.querySelectorAll(".periodos .hora")].find((el) => !el.value);
      if (!vazio) return avisar("Todos os horários já estão preenchidos");
      vazio.value = horaAgora();
      form.alterado = true;
      atualizarCalculo();
    },
    pausa: () => {
      form.jantar = alvo.dataset.valor === "60";
      form.almocoSaida = form.almocoVolta = "";
      form.alterado = true;
      alvo.parentElement.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b === alvo)));
      atualizarCalculo();
    },
    salvar: salvarRegistro, excluir: excluirRegistro, limpar: () => { form = formNovo(); render(); },
    editar: () => { form = formDe(dados.registros[chaveRegistro(alvo.dataset.data, ui.cliente)]); navegar("registrar", { manterForm: true }); },
    cliente: () => trocarCliente(alvo.dataset.valor),
    "mes-anterior": () => mudarMes(-1), "mes-seguinte": () => mudarMes(1), gerar, comprovante: gerarSoComprovante,
    "novo-gasto": () => abrirGasto(),
    "editar-gasto": () => abrirGasto(alvo.dataset.id),
    "voltar-gastos": () => editorGasto.fechar(),
    "exportar-gastos": () => exportarGastos(ui, { $, esc, abrirDialogo, fecharDialogo, avisar, baixarArquivos }),
    periodo: abrirPeriodo, "gerar-periodo": gerarPorPeriodo,
    "alternar-tema": () => escolherTema(temaEfetivo() === "dark" ? "light" : "dark"),
    tema: () => escolherTema(alvo.dataset.valor),
    "pausa-padrao": () => { dados.config.jantarPadrao = !dados.config.jantarPadrao; if (salvar()) render(); },
    "novo-item": () => abrirNovoItem(alvo.dataset.col),
    "salvar-item": () => salvarItem(alvo.dataset.col, alvo.dataset.destino || ""),
    "remover-item": () => removerItem(alvo.dataset.col, alvo.dataset.valor),
    "confirmar-modelo": confirmarModelo,
    "remover-modelo": () => removerModelo(alvo.dataset.id),
    "conectar-painel": abrirConexao,
    privacidade: abrirPrivacidade,
    "desconectar-painel": desconectarPainel,
    "enviar-painel": enviarAgora,
    "i-zerar": () => { const v = alvo.getAttribute("aria-checked") !== "true"; alvo.setAttribute("aria-checked", String(v)); if (importacao) importacao.zerar = v; },
    "zerar-vazios": () => { const m = modelos[ui.cliente]; if (!m) return; m.zerarVazios = !m.zerarVazios; try { guardarModelo(ui.cliente, m); } catch { /* segue */ } render(); },
    modelo: () => { fecharDialogo(); escolherModelo(alvo.dataset.id || null); }, backup: () => { if (usaPasta() && !dados.config.pastaBackup) guiaBackup(); else fazerBackup(); }, "backup-guia": () => fazerBackup(), "backup-trocar-pasta": () => fazerBackup({ trocarPasta: true }), restaurar: () => { fecharDialogo(); restaurarBackup(); }, fechar: fecharDialogo,
    "backup-ativar": () => definirLembreteBackup(true),
    "backup-recusar": () => definirLembreteBackup(false),
    "backup-adiar": () => { backupAdiadoAte = Date.now() + ADIAMENTO_BACKUP; atualizarFaixaBackup(); },
    "backup-lembrete": () => { if (precisaGuia()) guiaBackup(); else fazerBackup(); },
    "lembrete-backup": () => definirLembreteBackup(!dados.config.lembreteBackup),
    "atualizar-app": atualizarAgora,
    "novo-no-dia": () => {
      const { cliente, data } = alvo.dataset;
      ui.cliente = cliente; dados.config.cliente = cliente; salvar();
      form = formNovo(data);
      fecharDialogo(); render();
      avisar(`Novo ponto da ${nomeCliente(cliente)} em ${curta(data)}`);
    },
    "como-fechar": comoFecharApp,
  };
  if (acoes[alvo.dataset.acao]) { e.preventDefault(); acoes[alvo.dataset.acao](); }
});

document.addEventListener("input", (e) => {
  if (ui.aba === "inicio" && e.target.id?.startsWith("h-") && e.target.classList.contains("hora")) {
    mascaraHora(e.target);
    const campos = [...document.querySelectorAll(".inicio .hora")];
    const proximo = campos[campos.indexOf(e.target) + 1];
    if (horaOk(e.target.value) && proximo && !proximo.value) proximo.focus();
    return;
  }
  if (ui.aba !== "registrar" || !e.target.id?.startsWith("f-") || e.target.id === "f-data") return;
  form.alterado = true;
  if (e.target.classList.contains("hora")) {
    mascaraHora(e.target);
    // Horário completo: pula para o próximo campo de hora vazio, na ordem da tela.
    const campos = [...document.querySelectorAll(".hora")];
    const proximo = campos[campos.indexOf(e.target) + 1];
    if (horaOk(e.target.value) && proximo && !proximo.value) proximo.focus();
  }
  atualizarCalculo();
});
document.addEventListener("change", (e) => {
  // "+ Adicionar…" numa lista: volta à opção anterior e abre o cadastro.
  if (e.target.tagName === "SELECT" && e.target.value === NOVO_ITEM) {
    e.target.value = e.target.dataset.atual || "";
    return abrirNovoItem(e.target.dataset.col, e.target.id);
  }
  if (e.target.tagName === "SELECT" && "atual" in e.target.dataset) e.target.dataset.atual = e.target.value;
  // Padrões de Ajustes: salvam sozinhos ao escolher (sem botão Salvar).
  if (e.target.id?.startsWith("a-lista-")) { if (salvarAjustes(e.target)) avisar("Padrão salvo"); return; }
  if (ui.aba === "inicio" && e.target.id?.startsWith("h-") && e.target.classList?.contains("hora")) {
    completarHora(e.target);
    const { id, value } = e.target, dataTela = e.target.closest(".inicio")?.dataset.data;
    return setTimeout(() => salvarHoraHoje(id, value, dataTela));
  }
  if (ui.aba !== "registrar") return;
  if (e.target.id === "f-data") return escolherData(e.target.value);
  if (e.target.classList?.contains("hora")) completarHora(e.target);
  if (e.target.id?.startsWith("f-")) { form.alterado = true; atualizarCalculo(); }
});

// Toque no fundo escuro fecha a janela, mas só se o toque também começou no fundo: arrastar o mouse para
// selecionar um texto e soltar fora do campo não fecha (antes fechava e perdia o que foi digitado).
let toqueNoFundo = false;
$("#dialogo").addEventListener("pointerdown", (e) => { toqueNoFundo = e.target.id === "dialogo"; });
$("#dialogo").addEventListener("click", (e) => { if (e.target.id === "dialogo" && toqueNoFundo) fecharDialogo(); toqueNoFundo = false; });
// Ao voltar para o app (ex.: no dia seguinte), recarrega o formulário se nada foi digitado.
document.addEventListener("visibilitychange", () => {
  if (ui.aba === "inicio") atualizarRelogio();
  if (document.hidden) return;
  if (ui.aba === "registrar" && !form.alterado) navegar("registrar");
  enviarGastos();
  atualizarFaixaBackup();
});

// ---------- Atualização do app ----------
// O iPhone costuma só retomar o app aberto. Ao voltar para ele (e a cada 30 min aberto), procura versão nova.
// Quando ela já foi baixada, aparece uma faixa no topo: "Atualizar agora" recarrega o app na versão nova.
// Se mesmo assim não atualizar, "Como fechar o app" ensina a fechar e abrir de novo, passo a passo.
const CHAVE_ATUALIZANDO = "ponto-comau.atualizando";
let versaoApp = "";

function numeroVersao(v) { return String(v || "").replace(/^ponto-v/, ""); }

function perguntarVersao() {
  navigator.serviceWorker?.controller?.postMessage("versao");
}

function mostrarFaixaVersao() {
  const faixa = $("#faixa-versao");
  faixa.hidden = false;
  faixa.innerHTML = `<div class="pilha-v">
      <span class="lbl-forte">Nova versão do app disponível</span>
      <span class="dica">Toque em <b>Atualizar agora</b>. Leva poucos segundos e seus pontos continuam salvos.</span>
    </div>
    <div class="faixa-botoes">
      <button class="link mudo" data-acao="como-fechar">Não atualizou?</button>
      <button class="primario" data-acao="atualizar-app">Atualizar agora</button>
    </div>`;
}

function atualizarAgora() {
  if (ui.aba === "gasto" && !editorGasto.bloqueado && !confirm("Atualizar agora e descartar o gasto em edição?")) return;
  if (ui.aba === "registrar" && form.alterado && !confirm("Há um ponto sendo digitado que ainda não foi salvo. Se atualizar agora, ele será descartado.\n\nToque em Cancelar para salvar antes, ou em OK para atualizar.")) return;
  try { localStorage.setItem(CHAVE_ATUALIZANDO, String(Date.now())); } catch { /* segue sem o aviso de confirmação */ }
  location.reload();
}

// Passo a passo para fechar o app por completo e abrir de novo (quando o botão não basta).
function comoFecharApp() {
  const passos = ehAndroid
    ? `<li>Toque no botão de <b>apps recentes</b> (o quadrado ou as três linhas na parte de baixo da tela). Se não houver botões, deslize o dedo de baixo para cima e segure um instante.</li>
        <li>Encontre o <b>Ponto Automisa</b> e arraste-o para cima, até sumir.</li>
        <li>Volte para a tela inicial e abra o app de novo pelo ícone.</li>`
    : `<li>Deslize o dedo da parte de baixo da tela para cima e pare no meio da tela. Aparecem os apps abertos. Em iPhone com botão Início, aperte o botão duas vezes.</li>
        <li>Encontre o <b>Ponto Automisa</b> e arraste-o para cima, até sumir.</li>
        <li>Abra o app de novo pelo ícone na tela de início.</li>`;
  abrirDialogo(`<div class="folha">
      <h2>Como abrir a versão nova</h2>
      <p class="sub-folha">Se o aviso continuar aparecendo depois de tocar em Atualizar agora, feche o app por completo:</p>
      <ol class="passos">${passos}</ol>
      <p class="dica" style="margin:0 0 16px">Seus pontos, modelos e ajustes ficam guardados no aparelho e não se perdem.</p>
      <div class="pilha">
        <button class="primario" data-acao="atualizar-app">Tentar Atualizar agora</button>
        <button class="secundario" data-acao="fechar">Fechar</button>
      </div>
    </div>`);
}

if ("serviceWorker" in navigator && location.protocol !== "file:") {
  // Na primeira instalação a página já é a versão atual: só as trocas seguintes são versão nova.
  let ignorarProxima = !navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    perguntarVersao();
    if (ignorarProxima) { ignorarProxima = false; return; }
    mostrarFaixaVersao();
  });
  navigator.serviceWorker.addEventListener("message", (e) => {
    if (!e.data?.versao) return;
    versaoApp = numeroVersao(e.data.versao);
    if (ui.aba === "ajustes" && !$("#dialogo").open) render();
  });
  perguntarVersao();
  // Logo depois de tocar em Atualizar agora: confirma que deu certo.
  let atualizando = 0;
  try { atualizando = Number(localStorage.getItem(CHAVE_ATUALIZANDO)) || 0; localStorage.removeItem(CHAVE_ATUALIZANDO); } catch { /* sem armazenamento */ }
  if (Date.now() - atualizando < 120000) setTimeout(() => avisar("App atualizado para a versão nova"), 400);
  navigator.serviceWorker.register("sw.js").then((registro) => {
    const procurar = () => { if (!document.hidden) registro?.update?.().catch(() => {}); };
    document.addEventListener("visibilitychange", procurar);
    setInterval(procurar, 30 * 60 * 1000);
  }).catch(() => { /* app funciona sem offline */ });
}

// Fora do endereço oficial (site de teste no computador), mostra a etiqueta TESTE para não confundir com o app de verdade.
if (!/github\.io$/.test(location.hostname)) {
  const etiqueta = document.createElement("div");
  etiqueta.className = "etiqueta-teste";
  etiqueta.textContent = "VERSÃO DE TESTE";
  document.body.appendChild(etiqueta);
}
aplicarTema();
navegar(ui.aba);
aoMudarPainel(atualizarPainel);
registrarMudancas(dados, modelos);
window.addEventListener("online", enviarFila);
window.addEventListener("online", enviarGastos);
enviarGastos();
// Modelos antigos são analisados uma vez (alguns instantes) e a tela passa a seguir a planilha de cada cliente.
prepararModelos().then((mudou) => { if (mudou && (ui.aba !== "registrar" || !form.alterado)) navegar(ui.aba); pedirPlanilhaSeFaltar(); });
