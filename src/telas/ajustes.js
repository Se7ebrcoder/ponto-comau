import {
  dados, modelos, nomeCliente, ui, variosClientes, listasDe, campoLista, padraoLista, modoPares,
  temColunaPausa, clientesComModelo, rotuloOpcao, opcoesLista, guardarModelo, form, render,
} from "../estado.js";
import { confLista } from "../planilha/listas.js";
import { abrirDialogo, fecharDialogo, mostrarErro, avisar } from "../ui/dialogos.js";
import { esc, $ } from "../ui/dom.js";
import { temaEscolhido } from "../ui/tema.js";

// ---------- Tela: Ajustes ----------
export function telaAjustes({ secaoPainel, temPastaNoAparelho, descricaoPasta, dicaBackup, versaoApp }) {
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
export function abrirNovoItem(col, destino = "") {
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

export function salvarItem(col, destino, lerFormulario) {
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

export function removerItem(col, valor) {
  const ls = listaPorCol(col), m = modelos[ui.cliente];
  if (!ls || !m) return;
  if (!confirm(`Remover "${rotuloOpcao(ls, valor)}" da lista? Os pontos que já usam continuam com ele.`)) return;
  m.listas[col].extras = (m.listas[col].extras || []).filter((x) => x.codigo !== valor);
  try { guardarModelo(ui.cliente, m); avisar("Removido da lista"); render(); } catch { /* segue */ }
}

// Padrões das listas em Ajustes: salvam sozinhos ao escolher.
export function salvarAjustes(el) {
  const m = modelos[ui.cliente];
  if (!m) return false;
  m.listas = m.listas || {};
  m.listas[el.dataset.col] = { ...(m.listas[el.dataset.col] || {}), padrao: el.value };
  try { guardarModelo(ui.cliente, m); return true; } catch { return false; }
}
