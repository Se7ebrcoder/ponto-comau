import { chaveRegistro, CHAVE_ATUALIZANDO } from "./dados/armazenamento.js";
import {
  ui, render, carregarEstado, registrarTelas, ROTULO_GERAR, navegar, excluirRegistro, form, definirForm,
  formNovo, formDe, dados, trocarCliente, salvar, modelos, guardarModelo, nomeCliente, NOVO_ITEM,
} from "./estado.js";
import { dataExtensa, horaAgora, curta, horaOk } from "./nucleo/datas.js";
import { aoMudarPainel, registrarMudancas, enviarFila } from "./nuvem/sincronizacao.js";
import { telaAjustes, abrirNovoItem, salvarItem, removerItem, salvarAjustes } from "./telas/ajustes.js";
import {
  temPastaNoAparelho, descricaoPasta, dicaBackup, atualizarFaixaBackup, usaPasta, guiaBackup, fazerBackup,
  restaurarBackup, definirLembreteBackup, adiarBackup, precisaGuia, ehAndroid,
} from "./telas/backup.js";
import { enviarGastosAoPainel, telaGastos, acoesGastos, editorGasto, abrirGasto, exportarGastos } from "./telas/gastos.js";
import { gerar, gerarSoComprovante, abrirPeriodo, gerarPorPeriodo } from "./telas/gerar.js";
import {
  telaInicio, atualizarRelogio, pararRelogio, marcarAgora, escolherPausaHoje, salvarHoraHoje,
} from "./telas/inicio.js";
import {
  confirmarModelo, removerModelo, alternarZerar, escolherModelo, prepararModelos, pedirPlanilhaSeFaltar,
} from "./telas/modelo.js";
import {
  atualizarPainel, secaoPainel, abrirConexao, abrirPrivacidade, desconectarPainel, enviarAgora,
} from "./telas/painel.js";
import {
  telaRegistrar, atualizarCalculo, abrirHoje, salvarRegistro, lerFormulario, escolherData,
} from "./telas/registrar.js";
import { telaRegistros, atualizarBotaoGerar, mudarMes } from "./telas/registros.js";
import { avisar, abrirDialogo, fecharDialogo } from "./ui/dialogos.js";
import { cap, esc, navegacaoMes, $, baixarArquivos, mascaraHora, completarHora } from "./ui/dom.js";
import { escolherTema, temaEfetivo, aplicarTema } from "./ui/tema.js";

const enviarGastos = () => enviarGastosAoPainel(atualizarPainel);

function mudarTema(t) {
  escolherTema(t);
  if (ui.aba === "ajustes") render();
}

function ajustes() {
  return telaAjustes({ secaoPainel, temPastaNoAparelho, descricaoPasta, dicaBackup, versaoApp });
}

carregarEstado();
registrarTelas({
  inicio: () => ["Início", "", telaInicio, "", atualizarRelogio],
  registrar: () => ["Registrar", cap(dataExtensa(new Date())), telaRegistrar,
      '<button class="link mudo" data-acao="limpar">Limpar</button><button class="primario" data-acao="salvar">Salvar</button>', atualizarCalculo],
  registros: () => ["Registros", "Horas do mês", telaRegistros, `<button class="primario" data-acao="gerar">${ROTULO_GERAR}</button>`, atualizarBotaoGerar],
  ajustes: () => ["Ajustes", "Preferências do app", ajustes, ""],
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
    "salvar-item": () => salvarItem(alvo.dataset.col, alvo.dataset.destino || "", lerFormulario),
    "remover-item": () => removerItem(alvo.dataset.col, alvo.dataset.valor),
    "confirmar-modelo": confirmarModelo,
    "remover-modelo": () => removerModelo(alvo.dataset.id),
    "conectar-painel": () => abrirConexao(enviarGastos),
    privacidade: abrirPrivacidade,
    "desconectar-painel": desconectarPainel,
    "enviar-painel": () => enviarAgora(enviarGastos),
    "i-zerar": () => alternarZerar(alvo),
    "zerar-vazios": () => { const m = modelos[ui.cliente]; if (!m) return; m.zerarVazios = !m.zerarVazios; try { guardarModelo(ui.cliente, m); } catch { /* segue */ } render(); },
    modelo: () => { fecharDialogo(); escolherModelo(alvo.dataset.id || null); },
    backup: () => { if (usaPasta() && !dados.config.pastaBackup) guiaBackup(); else fazerBackup(); },
    "backup-guia": () => fazerBackup(),
    "backup-trocar-pasta": () => fazerBackup({ trocarPasta: true }),
    restaurar: () => { fecharDialogo(); restaurarBackup(enviarGastos); },
    fechar: fecharDialogo,
    "backup-ativar": () => definirLembreteBackup(true),
    "backup-recusar": () => definirLembreteBackup(false),
    "backup-adiar": adiarBackup,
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
