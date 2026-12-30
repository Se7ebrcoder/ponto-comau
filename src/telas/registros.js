import { ui, dados, listasDe, padraoLista, rotuloOpcao, render } from "../estado.js";
import { dataDe, curta, SEMANA, MESES } from "../nucleo/datas.js";
import { minutosTrabalhados, textoPeriodos, viraDia, fmtHM } from "../nucleo/horas.js";
import { registrosDoMes } from "../nucleo/registros.js";
import { valorLista } from "../planilha/listas.js";
import { esc, navegacaoMes, $ } from "../ui/dom.js";

// ---------- Tela: Registros ----------
export function telaRegistros() {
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

  return `${navegacaoMes(ui)}
    <div class="estatisticas">
      <div><span class="rotulo">Dias</span><span class="estat">${completos.length}</span></div>
      <div><span class="rotulo">Horas</span><span class="estat">${fmtHM(minutos)}</span></div>
    </div>
    ${lista.length ? `<div class="linha"><span class="lbl-forte cresce">Comprovante do mês</span><button class="link" data-acao="comprovante">Gerar imagem</button></div>` : ""}
    <div class="linha"><span class="lbl-forte cresce">Conferência por período</span><button class="link" data-acao="periodo">Escolher datas</button></div>
    ${lista.length ? `<ul class="lista">${itens}</ul>`
      : `<div class="vazio"><span>Nenhum registro em ${MESES[mes - 1].toLowerCase()}.</span><button class="link encostado" data-aba="registrar">Registrar um dia</button></div>`}`;
}

export function mudarMes(delta) {
  const d = new Date(ui.ano, ui.mes - 1 + delta, 1);
  [ui.ano, ui.mes] = [d.getFullYear(), d.getMonth() + 1];
  render();
}

export function atualizarBotaoGerar() {
  $('[data-acao="gerar"]').disabled = !registrosDoMes(dados.registros, ui.cliente, ui.ano, ui.mes).length;
}
