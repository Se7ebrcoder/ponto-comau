import {
  gravarModelo, NOMES_ANTIGOS, nPares as nParesDoModelo, modoPares as modoParesDoModelo,
  temColunaPausa as temColunaPausaDoModelo, guardarDados, carregar, carregarModelos, chaveRegistro,
} from "./dados/armazenamento.js";
import { chaveData, curta } from "./nucleo/datas.js";
import {
  periodosVazios, periodosDoPonto, validarPeriodos as validarPares, validarTurno, pontoSobreposto,
} from "./nucleo/horas.js";
import { registrosDoMes } from "./nucleo/registros.js";
import { registrarMudancas } from "./nuvem/sincronizacao.js";
import {
  rotuloPar as rotuloDoPar, listasDe as listasDoModelo, opcoesLista as opcoesDoModelo,
  rotuloOpcao as rotuloDaOpcao, padraoLista as padraoDoModelo, valorLista,
} from "./planilha/listas.js";
import { mostrarErro, avisar } from "./ui/dialogos.js";
import { esc, $ } from "./ui/dom.js";

export const ROTULO_GERAR = "Gerar planilha de horas";

export let dados;
// { [cliente]: { nome, arquivo, importadoEm, funcionario, base64, perfil, listas, zerarVazios } }
export let modelos;

/** Guarda o modelo de um cliente (lança erro se o armazenamento estiver cheio). */
export function guardarModelo(id, m) {
  gravarModelo(id, m);
  modelos[id] = m;
  registrarMudancas(dados, modelos);
}

const ORDEM_ANTIGA = ["comau", "gme", "ngc"];
export const clientesComModelo = () => Object.keys(modelos).filter((c) => modelos[c]).sort((a, b) =>
  ((ORDEM_ANTIGA.indexOf(a) + 1) || 99) - ((ORDEM_ANTIGA.indexOf(b) + 1) || 99) || String(modelos[a].importadoEm).localeCompare(String(modelos[b].importadoEm)));
// Clientes com modelo ou com pontos salvos (um ponto pode ser de um cliente cujo modelo saiu do aparelho).
export const clientesConhecidos = () => [...new Set([...clientesComModelo(), ...Object.values(dados.registros).map((r) => r.cliente)])];
export const variosClientes = () => clientesComModelo().length > 1;
export const nomeCliente = (id) => modelos[id]?.nome || NOMES_ANTIGOS[id] || String(id || "").toUpperCase();
export function clienteInicial() {
  const salvo = dados.config.cliente;
  if (salvo && modelos[salvo]) return salvo;
  return clientesComModelo()[0] || "comau";
}

export const nPares = (id = ui.cliente) => nParesDoModelo(modelos, id);
export const modoPares = (id = ui.cliente) => modoParesDoModelo(modelos, id);
export const temColunaPausa = (id = ui.cliente) => temColunaPausaDoModelo(modelos, id);
export const rotuloPar = (i) => rotuloDoPar(i, modelos[ui.cliente]);
export const listasDe = () => listasDoModelo(modelos[ui.cliente]);
export const opcoesLista = (ls) => opcoesDoModelo(ls, modelos[ui.cliente]);
export const rotuloOpcao = (ls, codigo) => rotuloDaOpcao(ls, codigo, modelos[ui.cliente]);
export const padraoLista = (ls) => padraoDoModelo(ls, modelos[ui.cliente]);

export const NOVO_ITEM = "__novo__";
const opcaoHtml = (valor, rotulo, atual) => `<option value="${esc(valor)}" ${valor === atual ? "selected" : ""}>${esc(rotulo)}</option>`;
export function campoLista(ls, id, atual, rotulo) {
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
export function salvar({ alterou = true, registros = dados.registros } = {}) {
  const proximo = { registros, config: { ...dados.config } };
  if (alterou) proximo.config.alteradoEm = new Date().toISOString();
  try {
    guardarDados(proximo);
  } catch {
    mostrarErro("Não foi possível salvar", "O armazenamento do aparelho está cheio ou bloqueado. Libere espaço e tente novamente.");
    return false;
  }
  dados = proximo;
  registrarMudancas(dados, modelos);
  return true;
}

export async function pedirPersistencia() {
  try { if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist(); } catch { /* opcional */ }
}

// ---------- Estado da interface ----------
export let ui;

export function carregarEstado() {
  dados = carregar();
  modelos = carregarModelos();
  const hoje = new Date();
  ui = { aba: "inicio", ano: hoje.getFullYear(), mes: hoje.getMonth() + 1, cliente: clienteInicial() };
}

export function restaurarDados(proximo, novos) {
  dados = proximo;
  modelos = { ...modelos, ...novos };
  registrarMudancas(dados, modelos);
  ui.cliente = clienteInicial();
  form = formNovo();
}

// `original` é a data do registro em edição (ou null se novo).
export let form;
export function definirForm(novo) { form = novo; }

const listasPadrao = () => Object.fromEntries(listasDe().map((ls) => [ls.col, padraoLista(ls)]));
export const formNovo = (data = chaveData(new Date())) => ({
  data, inicio: "", fim: "", jantar: !modoPares() && temColunaPausa() && dados.config.jantarPadrao, almocoSaida: "", almocoVolta: "",
  // Vários pares: campos De/Até; um par: início, fim e pausa.
  periodos: modoPares() ? periodosVazios(nPares()) : undefined,
  listas: listasPadrao(), obs: "", original: null, alterado: false,
});
export const formDe = (r) => ({
  data: r.data, inicio: r.inicio || "", fim: r.fim || "", jantar: !!r.jantar, almocoSaida: r.almocoSaida || "", almocoVolta: r.almocoVolta || "",
  periodos: modoPares() ? periodosDoPonto(r, nPares()) : undefined,
  listas: Object.fromEntries(listasDe().map((ls) => [ls.col, valorLista(r, ls) ?? padraoLista(ls)])),
  obs: r.obs || "", original: r.data, alterado: false,
});

export const validarPeriodos = (periodos) => validarPares(periodos, rotuloPar);

function validar(v) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v.data)) return "Informe a data.";
  const erroHorarios = modoPares() ? validarPeriodos(v.periodos) : validarTurno(v);
  if (erroHorarios) return erroHorarios;
  if (dados.registros[chaveRegistro(v.data, ui.cliente)] && v.data !== v.original) return `Já existe um registro em ${curta(v.data)}. Para alterá-lo, escolha esse dia de novo no calendário ou toque nele em Registros.`;
  const conflito = pontoSobreposto(v, dados.registros, ui.cliente);
  if (conflito) return `Este horário se sobrepõe ao ponto da ${nomeCliente(conflito.cliente)} de ${curta(conflito.data)} (${conflito.inicio}–${conflito.fim}).`;
  return "";
}

export function gravarRegistro(f) {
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

export function excluirRegistro() {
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

let telas, abrirHoje, enviarGastos, pararRelogio, atualizarFaixaBackup;

export function registrarTelas(registro, eventos) {
  telas = registro;
  ({ abrirHoje, enviarGastos, pararRelogio, atualizarFaixaBackup } = eventos);
}

export function navegar(aba, { manterForm = false, outrosClientes = true } = {}) {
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

export function render() {
  pararRelogio();
  const [titulo, sub, tela, acoes, montar] = telas[ui.aba]();
  $(".app").dataset.tela = ui.aba;
  $("#cab-titulo").textContent = titulo;
  $("#cab-sub").textContent = sub;
  $("#conteudo").innerHTML = (["gasto", "gastos"].includes(ui.aba) ? "" : seletorCliente()) + tela();
  $("#acoes").innerHTML = acoes;
  montar?.();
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

export function trocarCliente(cliente) {
  ui.cliente = cliente;
  dados.config.cliente = cliente;
  salvar();
  if (ui.aba === "registrar") abrirHoje();
  else render();
}
