import {
  gastosVisiveis, plural, reais, total, novoId, travado, lerNota, salvarGasto, guardarNotas, apagarNotas,
} from "../dados/gastos.js";
import { render, ui, salvar, pedirPersistencia, navegar } from "../estado.js";
import { pad, dataDe, SEMANA, MESES, chaveData } from "../nucleo/datas.js";
import { sincronizarGastos } from "../nuvem/gastos.js";
import { painelGastos } from "../nuvem/sincronizacao.js";
import { relatorio } from "../relatorios/gastos-pdf.js";
import { abrirDialogo, avisar } from "../ui/dialogos.js";
import { $, esc } from "../ui/dom.js";

const mesAtual = ui => `${ui.ano}-${pad(ui.mes)}`;
const aceitos = lista => lista.filter(g => g.situacao !== "r");
const itensMes = ui => gastosVisiveis().filter(g => g.date.startsWith(mesAtual(ui)))
  .sort((a, b) => a.date.localeCompare(b.date));

function situacao(g) {
  if (g.trava) return g.trava;
  if (g.invalido) return "Gasto inválido";
  if (g.pago_em) return "Pago";
  if (g.situacao === "a") return "Aprovado";
  if (g.situacao === "r") return "Recusado" + (g.motivo ? ": " + g.motivo : "");
  return g.enviado === g.rev ? "Em análise" : "Aguardando envio";
}

export function telaGastos(ui, esc, navegacao) {
  const lista = itensMes(ui), validos = aceitos(lista), conectado = !!painelGastos();
  const n = validos.length, sem = validos.filter(g => !g.files.length).length;
  const linhas = lista.map(g => {
    const dia = dataDe(g.date);
    const notas = g.files.length ? plural(g.files.length, "comprovante", "comprovantes") : "Sem comprovante";
    const detalhe = [conectado && situacao(g), notas, g.note].filter(Boolean).join(" · ");
    return `<li><button class="reg ${g.situacao === "r" ? "recusado" : ""}" data-acao="editar-gasto" data-id="${esc(g.id)}">
      <span class="reg-dia"><b>${dia.getDate()}</b><small>${SEMANA[dia.getDay()]}</small></span>
      <span class="reg-meio"><span class="reg-faixa">${esc(g.desc)}</span>
        <span class="reg-meta ${!g.files.length ? "sem-nota" : ""}">${esc(detalhe)}</span></span>
      <span class="reg-valor">${reais(g.value)}</span>
    </button></li>`;
  }).join("");
  return `${navegacao}
    <div class="total total-gastos">
      <span class="rotulo">Total do mês</span><span class="grande">${reais(total(validos))}</span>
      <span class="rotulo">${n ? plural(n, "item", "itens") + " · " + (sem ? sem + " sem comprovante" : "todos com comprovante")
        : lista.length ? "Nenhum gasto para reembolso" : "Nenhum gasto lançado"}</span>
    </div>
    ${lista.length ? `<ul class="lista">${linhas}</ul>` : `<div class="vazio"><span>Nenhum gasto em ${MESES[ui.mes - 1].toLowerCase()}.</span>
      <button class="link encostado" data-acao="novo-gasto">Lançar um gasto</button></div>`}`;
}

export function acoesGastos(ui) {
  return `<button class="secundario" data-acao="exportar-gastos" ${aceitos(itensMes(ui)).length ? "" : "disabled"}>Exportar mês</button>
    <button class="primario" data-acao="novo-gasto">Novo gasto</button>`;
}

function valorEmReais(texto) {
  const valor = texto.trim();
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(valor)) return Number(valor.replaceAll(".", "").replace(",", "."));
  return /^\d+([.,]\d{1,2})?$/.test(valor) ? Number(valor.replace(",", ".")) : 0;
}

function sugestoes() {
  const contagem = new Map();
  for (const { desc } of gastosVisiveis()) contagem.set(desc, (contagem.get(desc) || 0) + 1);
  const usados = [...contagem.keys()].sort((a, b) => contagem.get(b) - contagem.get(a));
  return [...new Set([...usados, "Combustível", "Pedágio", "Alimentação", "EPI"])].slice(0, 5);
}

async function prepararNota(file) {
  if (!file.size || file.size > 15 * 1024 * 1024) throw new Error("Escolha um arquivo de até 15 MB que não esteja vazio.");
  const id = novoId();
  const pdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
  let blob, w = 0, h = 0;
  if (pdf) {
    if (await file.slice(0, 5).text() !== "%PDF-") throw new Error("PDF inválido.");
    blob = file.slice(0, file.size, "application/pdf");
  } else {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      const escala = Math.min(1, 1800 / Math.max(img.naturalWidth, img.naturalHeight));
      const canvas = document.createElement("canvas");
      w = canvas.width = Math.max(1, Math.round(img.naturalWidth * escala));
      h = canvas.height = Math.max(1, Math.round(img.naturalHeight * escala));
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      blob = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", .82));
      if (!blob) throw new Error();
    } catch { throw new Error("Use um PDF ou uma foto que o navegador consiga abrir."); }
    finally { URL.revokeObjectURL(url); }
  }
  const name = (file.name.replace(/\.[^.]*$/, "") || "nota").slice(0, 96) + (pdf ? ".pdf" : ".jpg");
  return { meta: { id, name, type: blob.type, size: blob.size, w, h }, blob };
}

export function formularioGasto(g, data, { $, esc, abrirDialogo, avisar, voltar }) {
  const bloqueado = g && travado(g);
  const aviso = g && (bloqueado || g.situacao === "r" || g.invalido)
    ? situacao(g) + (bloqueado ? " Somente leitura." : ". Corrija e salve para enviar de novo.") : "";
  const files = [...(g?.files || [])], novos = new Map(), urls = new Map();
  let ocupado = false;
  const titulo = bloqueado ? "Gasto" : g ? "Editar gasto" : "Novo gasto";
  const acoes = `<button class="link mudo" data-acao="voltar-gastos">${bloqueado ? "Voltar" : "Cancelar"}</button>
    ${bloqueado ? "" : '<button class="primario" form="form-gasto" type="submit">Salvar gasto</button>'}`;
  const tela = () => `<form id="form-gasto" autocomplete="off">
    ${aviso ? `<p class="aviso-gasto">${esc(aviso)}</p>` : ""}
    <div class="total total-gastos"><span class="rotulo">Valor do gasto</span><span class="grande" id="total-gasto"></span></div>
    <fieldset ${bloqueado ? "disabled" : ""}>
      <label class="linha"><span class="lbl">Item</span><input name="item" maxlength="80" placeholder="Ex.: Combustível" value="${esc(g?.desc)}" required></label>
      ${bloqueado ? "" : `<div class="sugestoes" role="group" aria-label="Sugestões de item">${sugestoes().map(s =>
        `<button type="button">${esc(s)}</button>`).join("")}</div>`}
      <label class="linha"><span class="lbl cresce">Valor</span>R$<input name="valor" inputmode="decimal" maxlength="12" placeholder="0,00" required value="${g ? g.value.toFixed(2).replace(".", ",") : ""}"></label>
      <label class="linha"><span class="lbl">Data</span><input name="data" type="date" aria-label="Data do gasto" required min="1000-01-01" max="9999-12-31" value="${esc(g?.date || data)}"></label>
      <div class="linha"><input class="nota" name="obs" placeholder="Observação (opcional)" aria-label="Observação" maxlength="200" value="${esc(g?.note)}"></div>
    </fieldset>
    <h2 class="secao">Nota fiscal ou comprovante</h2>
    ${g?.semAnexos ? '<p class="dica">As notas originais não estão no backup.</p>' : ""}
    <ul class="notas"></ul>
    ${bloqueado ? (files.length ? "" : '<p class="dica">Sem comprovante neste aparelho</p>') : `<div class="anexar">
      <label><input type="file" accept="image/*" capture="environment">
        <svg viewBox="0 0 24 24"><path d="M4 7h3.5L9 4.5h6L16.5 7H20v12H4z"/><circle cx="12" cy="13" r="3.5"/></svg>Tirar foto</label>
      <label><input type="file" accept="image/*,application/pdf,.pdf" multiple>
        <svg viewBox="0 0 24 24"><path d="M12 15V4M8 8l4-4 4 4M4 15v5h16v-5"/></svg>Escolher arquivo</label>
      </div><span class="dica">Até 10 fotos ou PDFs de até 15 MB cada.</span>
      ${g ? '<button class="link perigo" type="button" id="excluir-gasto">Excluir este gasto</button>' : ""}`}
  </form>`;

  function fechar(mudou = false, data) {
    if (ocupado) return;
    for (const url of urls.values()) URL.revokeObjectURL(url);
    voltar(mudou, data);
  }

  async function miniaturas() {
    const lista = $(".notas");
    lista.innerHTML = files.map((f, i) => `<li>
      <button class="miniatura" type="button" data-ver="${i}" aria-label="Ver ${esc(f.name)}">
        ${f.w ? '<img alt="Foto">' : `<b>PDF</b><span>${esc(f.name)}</span>`}</button>
      ${bloqueado ? "" : `<button class="remover-nota" type="button" data-remover="${i}" aria-label="Remover ${esc(f.name)}">×</button>`}
    </li>`).join("") + (ocupado ? '<li class="miniatura">Carregando…</li>' : "");
    for (const botao of lista.querySelectorAll("[data-ver]")) {
      const f = files[botao.dataset.ver];
      try {
        if (!urls.has(f.id)) {
          const blob = novos.get(f.id) || await lerNota(f.id);
          if (!botao.isConnected) return;
          urls.set(f.id, URL.createObjectURL(blob));
        }
        if (f.w) $("img", botao).src = urls.get(f.id);
      } catch { botao.textContent = "Arquivo ausente"; }
    }
  }

  function montar() {
    const form = $("#form-gasto"), { valor, data, obs } = form.elements;
    const item = form.elements.namedItem("item");
    const atualizar = () => {
      $("#total-gasto").textContent = reais(valorEmReais(valor.value));
      for (const b of form.querySelectorAll(".sugestoes button")) b.setAttribute("aria-pressed", b.textContent === item.value);
    };
    const aguardar = ativo => {
      ocupado = ativo;
      for (const b of document.querySelectorAll("#acoes button, #form-gasto button, .anexar input")) b.disabled = ativo;
    };
    atualizar();
    miniaturas();
    form.oninput = atualizar;
    valor.onblur = () => {
      const n = valorEmReais(valor.value);
      if (n) valor.value = n.toFixed(2).replace(".", ",");
    };
    form.onchange = async e => {
      if (e.target.type !== "file" || ocupado || bloqueado) return;
      const anexos = [...e.target.files];
      e.target.value = "";
      if (anexos.length + files.length > 10) return avisar("Use até 10 arquivos por gasto.");
      aguardar(true);
      miniaturas();
      try {
        for (const anexo of anexos) {
          const { meta, blob } = await prepararNota(anexo);
          files.push(meta);
          novos.set(meta.id, blob);
        }
      } catch (e) { avisar(e.message); }
      finally { aguardar(false); miniaturas(); }
    };
    form.onclick = e => {
      const b = e.target.closest("button");
      if (!b || ocupado) return;
      if (b.closest(".sugestoes")) {
        item.value = b.textContent;
        atualizar();
        if (!valor.value) valor.focus();
      } else if (b.hasAttribute("data-ver")) {
        const f = files[b.dataset.ver], url = urls.get(f.id);
        if (!url) return avisar("Comprovante indisponível no aparelho.");
        if (f.w) abrirDialogo(`<div class="folha"><img class="ver-nota" alt="Comprovante" src="${url}"><button class="primario" data-acao="fechar">Fechar</button></div>`);
        else window.open(url, "_blank", "noopener");
      } else if (!bloqueado && b.hasAttribute("data-remover")) {
        const [f] = files.splice(b.dataset.remover, 1);
        novos.delete(f.id);
        URL.revokeObjectURL(urls.get(f.id));
        urls.delete(f.id);
        miniaturas();
      } else if (!bloqueado && b.id === "excluir-gasto" && confirm("Excluir este gasto e seus comprovantes?")) {
        try {
          if (!salvarGasto(g, null)) return conflito();
          fechar(true);
          avisar("Gasto excluído");
        } catch { avisar("Não foi possível excluir o gasto."); }
      }
    };
    function conflito() {
      fechar();
      avisar("O gasto mudou. Confira a situação antes de editar.");
    }
    form.onsubmit = async e => {
      e.preventDefault();
      if (bloqueado || ocupado) return;
      const desc = item.value.trim(), value = valorEmReais(valor.value);
      if (!desc) { avisar("Informe o item"); return item.focus(); }
      if (!value) { avisar("Informe um valor positivo com até duas casas decimais."); return valor.focus(); }
      if (g?.notasRemotas?.length && !confirm("As notas originais estão no painel. Salvar esta edição vai substituí-las pelos anexos deste formulário. Continuar?")) return;
      aguardar(true);
      const adicionados = files.filter(f => novos.has(f.id));
      let salvo = false;
      try {
        if (novos.size) await guardarNotas(novos);
        salvo = salvarGasto(g, { desc, value, date: data.value, note: obs.value.trim(), files });
      } catch { return avisar("Não foi possível salvar. Confira o espaço no aparelho."); }
      finally {
        if (!salvo) apagarNotas(adicionados);
        aguardar(false);
      }
      if (!salvo) return conflito();
      fechar(true, data.value);
      avisar(files.length ? "Gasto salvo" : "Gasto salvo sem comprovante");
    };
  }
  return { titulo, tela, acoes, montar, fechar, id: g?.id, bloqueado };
}

export function exportarGastos(ui, { $, esc, abrirDialogo, fecharDialogo, avisar, baixarArquivos }) {
  const lista = aceitos(itensMes(ui)), mes = mesAtual(ui);
  const titulo = `Gastos de ${MESES[ui.mes - 1].toLowerCase()} de ${ui.ano}`;
  const sem = lista.filter(g => !g.files.length), arquivos = lista.flatMap(g => g.files);
  const zip = arquivos.some(f => !f.w);
  abrirDialogo(`<div class="folha">
    <h2>${titulo}</h2>
    <div class="grande">${reais(total(lista))}</div>
    <p class="sub-folha">${plural(lista.length, "item", "itens")} · ${plural(arquivos.length, "comprovante", "comprovantes")}</p>
    ${sem.length ? `<p class="aviso-gasto">Sem comprovante: ${esc(sem.map(g => g.desc).join(", "))}</p>` : ""}
    <p class="sub-folha">${zip ? "ZIP com o relatório e as notas em PDF." : "Relatório em PDF."} As fotos entram no relatório.</p>
    <div class="pilha">
      <label class="lbl" for="autor-gastos">Seu nome no relatório (opcional)</label>
      <input class="campo-texto" id="autor-gastos" maxlength="70">
      <button class="primario" id="gerar-gastos">Gerar arquivo</button>
      <button class="secundario" data-acao="fechar">Cancelar</button>
    </div>
  </div>`);
  const botao = $("#gerar-gastos");
  botao.onclick = async () => {
    botao.disabled = true;
    botao.textContent = "Gerando…";
    try {
      const arquivo = await relatorio(lista, mes, titulo, $("#autor-gastos").value.trim(), window.JSZip);
      if (!botao.isConnected || !$("#dialogo").open) return;
      const compartilhar = navigator.canShare?.({ files: [arquivo] });
      abrirDialogo(`<div class="folha">
        <h2>${arquivo.name}</h2>
        <p class="sub-folha">${Math.ceil(arquivo.size / 1024)} KB</p>
        <div class="pilha">
          ${compartilhar ? '<button class="primario" id="compartilhar-gastos">Compartilhar</button>' : ""}
          <button class="${compartilhar ? "secundario" : "primario"}" id="baixar-gastos">Baixar</button>
          <button class="secundario" data-acao="fechar">Fechar</button>
        </div>
      </div>`);
      $("#baixar-gastos").onclick = () => { baixarArquivos([arquivo]); fecharDialogo(); };
      if (compartilhar) $("#compartilhar-gastos").onclick = async () => {
        try { await navigator.share({ files: [arquivo] }); fecharDialogo(); }
        catch (e) { if (e.name !== "AbortError") $("#compartilhar-gastos").textContent = "Tente baixar o arquivo"; }
      };
    } catch (e) {
      if (!botao.isConnected) return;
      fecharDialogo();
      avisar(e.message === "Comprovante ausente" ? "Um comprovante não está mais no aparelho." : "Não foi possível gerar o relatório.");
    }
  };
}

// ---------- Gastos ----------
export let editorGasto;
export function abrirGasto(id) {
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

export function enviarGastosAoPainel(atualizarPainel) {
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
