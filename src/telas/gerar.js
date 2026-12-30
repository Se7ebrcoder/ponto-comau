import {
  modelos, dados, nomeCliente, nPares, variosClientes, ui, ROTULO_GERAR, clientesConhecidos, salvar, render,
} from "../estado.js";
import { pad, chaveData, dataDe, dataBR, MESES } from "../nucleo/datas.js";
import { fmtHM } from "../nucleo/horas.js";
import { registrosDoPeriodo } from "../nucleo/registros.js";
import { exportarMes, exportarPeriodo, criarComprovante } from "../planilha/exportacao.js";
import { abrirDialogo, mostrarErro, mensagemDe } from "../ui/dialogos.js";
import { esc, $, entregarArquivos } from "../ui/dom.js";

// ---------- Gerar planilha ----------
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

export async function gerar() {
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

export function abrirPeriodo() {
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

export async function gerarPorPeriodo() {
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
export async function gerarSoComprovante() {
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
