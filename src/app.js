import {
  CHAVE_BOAS_VINDAS, NOMES_ANTIGOS, apagarModelo, migrarListas, normalizarRegistros, PADRAO, chaveModelo,
  CHAVE, chaveRegistro, CHAVE_ATUALIZANDO,
} from "./dados/armazenamento.js";
import { gerarBackup, MAX_BACKUP, ErroBackup, validarBackup, mesclarGastos, gravarRestauracao } from "./dados/backup.js";
import { gastosVisiveis, travado, lerGastos, CHAVE_GASTOS } from "./dados/gastos.js";
import {
  render, ui, salvar, pedirPersistencia, navegar, clientesComModelo, nomeCliente, modelos, guardarModelo,
  dados, definirForm, formNovo, clienteInicial, nPares, variosClientes, ROTULO_GERAR, clientesConhecidos,
  listasDe, campoLista, padraoLista, modoPares, temColunaPausa, rotuloOpcao, opcoesLista, form,
  validarPeriodos, restaurarDados, carregarEstado, registrarTelas, excluirRegistro, formDe, trocarCliente,
  NOVO_ITEM,
} from "./estado.js";
import { MIME_XLSM, MIME_XLSX, paraBase64, deBase64 } from "./nucleo/arquivos.js";
import { pad, chaveData, semAcento, dataDe, dataBR, MESES, dataExtensa, horaAgora, curta, horaOk } from "./nucleo/datas.js";
import { fmtHM, validarTurno } from "./nucleo/horas.js";
import { registrosDoPeriodo } from "./nucleo/registros.js";
import { sincronizarGastos, pendenciasGastos } from "./nuvem/gastos.js";
import { registrarMudancas, estadoPainel, conectar, desconectar, enviarFila, aoMudarPainel } from "./nuvem/sincronizacao.js";
import { conferirTamanho, lerPlanilha, analisar, VERSAO_ADAPTADOR } from "./planilha/adaptador.js";
import { exportarMes, exportarPeriodo, criarComprovante } from "./planilha/exportacao.js";
import { aplicarAjustes, confLista } from "./planilha/listas.js";
import { formularioGasto, telaGastos, acoesGastos, exportarGastos } from "./telas/gastos.js";
import {
  telaInicio, atualizarRelogio, pararRelogio, marcarAgora, escolherPausaHoje, salvarHoraHoje,
} from "./telas/inicio.js";
import {
  lerFormulario, telaRegistrar, atualizarCalculo, abrirHoje, salvarRegistro, escolherData,
} from "./telas/registrar.js";
import { telaRegistros, atualizarBotaoGerar, mudarMes } from "./telas/registros.js";
import { abrirDialogo, avisar, mostrarErro, mensagemDe, fecharDialogo } from "./ui/dialogos.js";
import {
  $, esc, escolherArquivo, entregarArquivos, baixarArquivos, cap, navegacaoMes, mascaraHora, completarHora,
} from "./ui/dom.js";
import { temaEscolhido, escolherTema, temaEfetivo, aplicarTema } from "./ui/tema.js";

// ---------- Backup ----------
const ARQUIVO_BACKUP = "backup-pontos.json";
const PASTA_BACKUP = "Backup Pontos";
const INTERVALO_BACKUP = 24 * 60 * 60 * 1000;
const ADIAMENTO_BACKUP = 6 * 60 * 60 * 1000; // "Depois": o lembrete volta em 6 horas
// No Android, o navegador pode gravar direto numa pasta; se não puder, o arquivo vai para Downloads.
const ehAndroid = /Android/i.test(navigator.userAgent);
const temPastaNoAparelho = ehAndroid && !!window.showDirectoryPicker;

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
// Ao abrir o app sem planilha, pede para importar (uma vez por abertura; "Agora não" deixa só o aviso da tela).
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
  definirForm(formNovo());
  render();
}

function removerModelo(id) {
  const qtd = Object.values(dados.registros).filter((r) => r.cliente === id).length;
  if (!confirm(`Remover a planilha ${nomeCliente(id)} deste aparelho?${qtd ? ` Os ${qtd} pontos dela continuam salvos e voltam a aparecer se você importar a planilha de novo.` : ""}`)) return;
  try { apagarModelo(id); } catch { return mostrarErro("Planilha não removida", "Confira a permissão de armazenamento do aparelho."); }
  delete modelos[id];
  if (ui.cliente === id) {
    ui.cliente = clienteInicial();
    dados.config.cliente = ui.cliente;
    if (!salvar({ alterou: false })) registrarMudancas(dados, modelos);
  } else registrarMudancas(dados, modelos);
  definirForm(formNovo());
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
      m.listas = m.listas || migrarListas(id, m.perfil, dados.config);
      guardarModelo(id, m);
      mudou = true;
    } catch { /* sem perfil, a tela usa início, fim e pausa; a planilha pede um modelo novo ao gerar */ }
  }
  return mudou;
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
  restaurarDados(proximo, novos);
  render();
  avisar(`${qtd} registros restaurados · ${adicionados} gastos adicionados`);
  enviarGastos();
}

function mudarTema(t) {
  escolherTema(t);
  if (ui.aba === "ajustes") render();
}

carregarEstado();
registrarTelas({
  inicio: () => ["Início", "", telaInicio, "", atualizarRelogio],
  registrar: () => ["Registrar", cap(dataExtensa(new Date())), telaRegistrar,
      '<button class="link mudo" data-acao="limpar">Limpar</button><button class="primario" data-acao="salvar">Salvar</button>', atualizarCalculo],
  registros: () => ["Registros", "Horas do mês", telaRegistros, `<button class="primario" data-acao="gerar">${ROTULO_GERAR}</button>`, atualizarBotaoGerar],
  ajustes: () => ["Ajustes", "Preferências do app", telaAjustes, ""],
  gastos: () => ["Gastos", "Para reembolso", () => telaGastos(ui, esc, navegacaoMes(ui)), acoesGastos(ui)],
  gasto: () => [editorGasto.titulo, "Para reembolso", editorGasto.tela, editorGasto.acoes, () => editorGasto.montar()],
}, { abrirHoje, enviarGastos, pararRelogio, atualizarFaixaBackup });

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
    salvar: salvarRegistro, excluir: excluirRegistro, limpar: () => { definirForm(formNovo()); render(); },
    editar: () => { definirForm(formDe(dados.registros[chaveRegistro(alvo.dataset.data, ui.cliente)])); navegar("registrar", { manterForm: true }); },
    cliente: () => trocarCliente(alvo.dataset.valor),
    "mes-anterior": () => mudarMes(-1), "mes-seguinte": () => mudarMes(1), gerar, comprovante: gerarSoComprovante,
    "novo-gasto": () => abrirGasto(),
    "editar-gasto": () => abrirGasto(alvo.dataset.id),
    "voltar-gastos": () => editorGasto.fechar(),
    "exportar-gastos": () => exportarGastos(ui, { $, esc, abrirDialogo, fecharDialogo, avisar, baixarArquivos }),
    periodo: abrirPeriodo, "gerar-periodo": gerarPorPeriodo,
    "alternar-tema": () => mudarTema(temaEfetivo() === "dark" ? "light" : "dark"),
    tema: () => mudarTema(alvo.dataset.valor),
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
      definirForm(formNovo(data));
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
