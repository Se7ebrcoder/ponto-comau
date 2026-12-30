import { CHAVE_BOAS_VINDAS, NOMES_ANTIGOS, apagarModelo, migrarListas } from "../dados/armazenamento.js";
import {
  clientesComModelo, nomeCliente, modelos, guardarModelo, ui, dados, salvar, pedirPersistencia, definirForm,
  formNovo, render, clienteInicial,
} from "../estado.js";
import { MIME_XLSM, MIME_XLSX, paraBase64, deBase64 } from "../nucleo/arquivos.js";
import { semAcento } from "../nucleo/datas.js";
import { registrarMudancas } from "../nuvem/sincronizacao.js";
import { conferirTamanho, lerPlanilha, analisar, VERSAO_ADAPTADOR } from "../planilha/adaptador.js";
import { aplicarAjustes } from "../planilha/listas.js";
import { abrirDialogo, mostrarErro, mensagemDe, fecharDialogo, avisar } from "../ui/dialogos.js";
import { $, escolherArquivo, esc } from "../ui/dom.js";

// Ao abrir o app sem planilha, pede para importar (uma vez por abertura; "Agora não" deixa só o aviso da tela).
export function pedirPlanilhaSeFaltar({ sempre = false } = {}) {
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

export async function escolherModelo(idTrocar = null) {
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

export function confirmarModelo() {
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

export function removerModelo(id) {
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

export function alternarZerar(alvo) {
  const v = alvo.getAttribute("aria-checked") !== "true";
  alvo.setAttribute("aria-checked", String(v));
  if (importacao) importacao.zerar = v;
}

// Modelos sem leitura (antigos) ou lidos por um detector mais velho: o app analisa o arquivo guardado de novo
// (alguns instantes) e reaplica as correções de coluna do usuário. Assim toda melhoria vale para as planilhas já importadas.
export async function prepararModelos() {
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
