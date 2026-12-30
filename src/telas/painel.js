import { gastosVisiveis } from "../dados/gastos.js";
import { dados, modelos } from "../estado.js";
import { pendenciasGastos } from "../nuvem/gastos.js";
import { estadoPainel, conectar, desconectar, registrarMudancas, enviarFila } from "../nuvem/sincronizacao.js";
import { abrirDialogo, fecharDialogo, avisar, mostrarErro } from "../ui/dialogos.js";
import { esc, $ } from "../ui/dom.js";
import { renderizar } from "../ui/turnstile.js";

const CHAVE_TURNSTILE = "0x4AAAAAAHJ9JbcOWXwwWS50";

// ---------- Aviso de privacidade (LGPD) ----------
// Texto genérico: o nome da empresa e o contato ficam com o responsável, nunca no código público.
const AVISO_PRIVACIDADE = `
  <h3>Sem conexão com o painel</h3>
  <p>Seus pontos, planilhas, gastos, notas e backups ficam só neste aparelho. O app não envia nada para a internet.</p>
  <h3>Ao conectar ao painel da empresa</h3>
  <p>Ao conectar, a Cloudflare, por meio do serviço Turnstile, verifica uma única vez se quem está se conectando é uma pessoa e não um robô. Essa verificação só acontece na tela de conexão.</p>
  <p><b>O que é enviado:</b> a data, os horários, as pausas, as observações e as opções de cada ponto, e os modelos de planilha importados neste aparelho (com os dados que já estiverem neles, como nome, função e cliente).</p>
  <p>Os gastos lançados e as fotos e PDFs das notas também vão para o painel, para conferência e reembolso.</p>
  <p><b>Para quê:</b> para a empresa que forneceu a sua chave conferir suas horas e gerar suas planilhas e comprovantes.</p>
  <p><b>Quem trata os dados:</b> a empresa que forneceu a chave é a responsável (controladora). Os dados ficam guardados em servidor no Brasil, contratado por ela. Só os administradores do painel, com senha e código de verificação, têm acesso. O painel só lê os pontos: quem altera é você, pelo app.</p>
  <p><b>Por quanto tempo:</b> enquanto você estiver conectado e, depois, pelo prazo que a empresa precisar guardar os registros de jornada pela lei.</p>
  <p><b>Seus direitos:</b> você pode pedir à empresa acesso, correção ou exclusão dos seus dados e informações sobre o uso deles. Fale com o seu responsável.</p>
  <p><b>Para parar:</b> toque em <i>Desconectar deste celular</i>, em Ajustes. Os envios param na hora, e o que já foi enviado continua com a empresa.</p>`;

export function abrirPrivacidade() {
  abrirDialogo(`<div class="folha aviso-privacidade">
    <h2>Aviso de privacidade</h2>
    ${AVISO_PRIVACIDADE}
    <div class="pilha"><button type="button" class="secundario" data-acao="fechar">Fechar</button></div>
  </div>`);
}

// ---------- Ajustes: painel da empresa ----------
export function secaoPainel() {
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

export function atualizarPainel() {
  const el = $("#painel-empresa");
  if (el) el.innerHTML = secaoPainel();
}

export function abrirConexao(enviarGastos) {
  abrirDialogo(`<form class="folha" id="conexao-painel">
    <h2>Conectar ao painel</h2>
    <p class="sub-folha">Ao conectar, seus pontos, modelos de planilha, gastos e notas (fotos e PDFs) passam a ser enviados ao painel da empresa. Seus dados continuam também neste aparelho.</p>
    <details class="aviso-privacidade"><summary>Ler o aviso de privacidade completo</summary>${AVISO_PRIVACIDADE}</details>
    <label class="lbl-forte" for="chave-painel">Chave do painel</label>
    <input class="campo-texto" id="chave-painel" autocapitalize="characters" autocomplete="off" spellcheck="false" autocorrect="off" required>
    <label class="linha"><input type="checkbox" required><span class="lbl cresce">Li o aviso de privacidade e autorizo o envio ao painel.</span></label>
    <div id="verificacao-painel" style="min-height:65px;text-align:center"></div>
    <p class="dica" role="alert" style="color:var(--perigo)"></p>
    <button type="button" class="link" id="repetir-verificacao" hidden>Tentar de novo</button>
    <div class="pilha">
      <button type="submit" class="primario" disabled>Conectar ao painel</button>
      <button type="button" class="secundario" data-acao="fechar">Cancelar</button>
    </div>
  </form>`);
  const formulario = $("#conexao-painel"), campo = $("#chave-painel");
  const autorizacao = $("[type=checkbox]", formulario), botao = $("[type=submit]", formulario);
  const erro = $("[role=alert]", formulario), repetir = $("#repetir-verificacao");
  const controle = new AbortController();
  let widget, captcha = "", conectando = false;

  function atualizarBotao() {
    botao.disabled = conectando || !campo.value.trim() || !autorizacao.checked || !captcha;
  }
  function verificar() {
    widget?.remover();
    repetir.hidden = true;
    erro.textContent = "";
    widget = renderizar($("#verificacao-painel"), CHAVE_TURNSTILE, token => {
      captcha = token;
      atualizarBotao();
    }, () => {
      captcha = "";
      atualizarBotao();
      erro.textContent = "Não foi possível carregar a verificação de segurança. Confira a internet e tente de novo.";
      repetir.hidden = false;
    });
  }
  campo.oninput = autorizacao.onchange = atualizarBotao;
  repetir.onclick = verificar;
  verificar();
  $("#dialogo").addEventListener("close", () => {
    campo.value = "";
    captcha = "";
    controle.abort();
    widget.remover();
  }, { once: true });
  formulario.onsubmit = async (e) => {
    e.preventDefault();
    atualizarBotao();
    if (botao.disabled) return;
    conectando = true;
    botao.disabled = true;
    botao.textContent = "Conectando…";
    erro.textContent = "";
    try {
      const pedido = conectar(campo.value, dados, modelos, controle.signal, captcha);
      captcha = "";
      campo.value = "";
      await pedido;
      fecharDialogo();
      avisar("Conectado ao painel");
      enviarGastos();
    } catch (e) {
      erro.textContent = e instanceof DOMException ? "Confira a permissão de armazenamento do aparelho." : e.message;
    } finally {
      conectando = false;
      botao.textContent = "Conectar ao painel";
      captcha = "";
      atualizarBotao();
      widget.resetar();
    }
  };
}

export function desconectarPainel() {
  if (!confirm("Desconectar deste celular e parar os envios ao painel? Os pontos e as planilhas continuarão neste aparelho.")) return;
  try { desconectar(); }
  catch { mostrarErro("Não foi possível apagar a conexão", "Confira a permissão de armazenamento do aparelho."); }
}

export async function enviarAgora(enviarGastos) {
  registrarMudancas(dados, modelos);
  await Promise.all([enviarFila(), enviarGastos()]);
  const estado = estadoPainel();
  if (estado.conectado && !estado.pendentes && pendenciasGastos() === 0 && !gastosVisiveis().some(g => g.invalido || g.trava))
    avisar("Tudo enviado ao painel");
}
