import {
  normalizarRegistros, PADRAO, NOMES_ANTIGOS, migrarListas, chaveModelo, CHAVE, chaveRegistro,
  CHAVE_ATUALIZANDO,
} from "./dados/armazenamento.js";
import { gerarBackup, MAX_BACKUP, ErroBackup, validarBackup, mesclarGastos, gravarRestauracao } from "./dados/backup.js";
import { gastosVisiveis, travado, lerGastos, CHAVE_GASTOS } from "./dados/gastos.js";
import {
  render, ui, salvar, pedirPersistencia, navegar, dados, modelos, nomeCliente, variosClientes, listasDe,
  campoLista, padraoLista, modoPares, temColunaPausa, clientesComModelo, rotuloOpcao, opcoesLista,
  guardarModelo, form, validarPeriodos, restaurarDados, carregarEstado, registrarTelas, ROTULO_GERAR,
  excluirRegistro, definirForm, formNovo, formDe, trocarCliente, NOVO_ITEM,
} from "./estado.js";
import { deBase64 } from "./nucleo/arquivos.js";
import { pad, chaveData, dataExtensa, horaAgora, curta, horaOk } from "./nucleo/datas.js";
import { validarTurno } from "./nucleo/horas.js";
import { sincronizarGastos, pendenciasGastos } from "./nuvem/gastos.js";
import { estadoPainel, conectar, desconectar, registrarMudancas, enviarFila, aoMudarPainel } from "./nuvem/sincronizacao.js";
import { analisar, lerPlanilha } from "./planilha/adaptador.js";
import { confLista, aplicarAjustes } from "./planilha/listas.js";
import { formularioGasto, telaGastos, acoesGastos, exportarGastos } from "./telas/gastos.js";
import { gerar, gerarSoComprovante, abrirPeriodo, gerarPorPeriodo } from "./telas/gerar.js";
import {
  telaInicio, atualizarRelogio, pararRelogio, marcarAgora, escolherPausaHoje, salvarHoraHoje,
} from "./telas/inicio.js";
import {
  confirmarModelo, removerModelo, alternarZerar, escolherModelo, prepararModelos, pedirPlanilhaSeFaltar,
} from "./telas/modelo.js";
import {
  lerFormulario, telaRegistrar, atualizarCalculo, abrirHoje, salvarRegistro, escolherData,
} from "./telas/registrar.js";
import { telaRegistros, atualizarBotaoGerar, mudarMes } from "./telas/registros.js";
import { abrirDialogo, avisar, fecharDialogo, mostrarErro } from "./ui/dialogos.js";
import {
  $, esc, baixarArquivos, entregarArquivos, escolherArquivo, cap, navegacaoMes, mascaraHora, completarHora,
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
    "i-zerar": () => alternarZerar(alvo),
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
