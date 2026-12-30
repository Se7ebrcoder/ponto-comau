import { chaveRegistro } from "../dados/armazenamento.js";
import {
  definirForm, formNovo, render, form, dados, ui, formDe, clientesConhecidos, nPares, rotuloPar,
  clientesComModelo, modoPares, temColunaPausa, listasDe, campoLista, NOVO_ITEM, nomeCliente, salvar,
  gravarRegistro, navegar,
} from "../estado.js";
import { curta, dataDe } from "../nucleo/datas.js";
import { periodosDoPonto, resumoPeriodos, minutosTrabalhados, fmtHM, viraDia, temHorarioDigitado } from "../nucleo/horas.js";
import { avisar, abrirDialogo, mostrarInfo } from "../ui/dialogos.js";
import { campoHora, esc, $ } from "../ui/dom.js";

// Tela Registrar no dia de hoje: se hoje já tem ponto salvo, ele abre preenchido para editar.
// Com outrosClientes, um ponto de hoje só de outro cliente troca para o layout dele (com aviso).
export function abrirHoje({ avisarAbertura = false, outrosClientes = false } = {}) {
  definirForm(formNovo());
  render();
  const hoje = form.data;
  const meu = dados.registros[chaveRegistro(hoje, ui.cliente)];
  if (meu) {
    definirForm({ ...formDe(meu), doCalendario: true });
    render();
    if (avisarAbertura) avisar(meu.fim || meu.periodos ? "Ponto de hoje aberto para editar" : `Ponto de hoje em aberto: início às ${meu.inicio}`);
    return;
  }
  if (outrosClientes && clientesConhecidos().some((c) => c !== ui.cliente && dados.registros[chaveRegistro(hoje, c)])) escolherData(hoje);
}

// ---------- Tela: Registrar ----------
const linhaHora = (campo, valor, rotulo) => `<div class="linha">
        <span class="lbl cresce">${rotulo}</span>
        ${campoHora(`f-${campo}`, valor, rotulo)}
        <button class="link" data-acao="agora" data-campo="${campo}">Agora</button>
      </div>`;

// Vários pares (ex.: manhã, tarde e noite): De/Até de cada par, com os nomes da planilha. "Agora" preenche o próximo vazio.
function blocoPeriodos(f) {
  const n = nPares();
  if (!f.periodos || f.periodos.length !== n) f.periodos = periodosDoPonto(f, n);
  const linha = (i) => `<span class="lbl">${esc(rotuloPar(i))}${i === n - 1 ? ' <span class="mais1" id="c-mais1" hidden>+1</span>' : ""}</span>
        ${campoHora(`f-p${i}-de`, f.periodos[i][0], `${rotuloPar(i)}, de`)}
        ${campoHora(`f-p${i}-ate`, f.periodos[i][1], `${rotuloPar(i)}, até`)}`;
  return `<div class="linha">
        <span class="lbl cresce">Horários</span>
        <button class="link" data-acao="agora-periodo">Agora</button>
      </div>
      <div class="periodos">
        <span></span><span class="dica">De</span><span class="dica">Até</span>
        ${Array.from({ length: n }, (_, i) => linha(i)).join("")}
      </div>`;
}

// Sem nenhuma planilha cadastrada: aviso fixo no topo da tela Registrar, com o botão de importar.
const avisoSemPlanilha = () => (clientesComModelo().length ? "" : `<div class="cartao-convite">
      <span class="lbl-forte">Nenhuma planilha cadastrada</span>
      <span class="dica">Importe a planilha de horas do seu cliente para o app montar a tela de ponto e gerar a planilha do mês.</span>
      <button class="primario" data-acao="modelo">Importar planilha</button>
    </div>`);

export function telaRegistrar() {
  const f = form;
  const pares = modoPares();
  const comPausa = f.jantar || (f.almocoSaida && f.almocoVolta);
  return `${avisoSemPlanilha()}<div class="total">
      <span class="rotulo">Horas trabalhadas</span>
      <span class="grande" id="c-horas">00:00 h</span>
      <span class="rotulo num" id="c-sub">0 min</span>
    </div>
    <div>
      <label class="linha linha-data">
        <span class="lbl">Data</span>
        <span class="valor" id="c-data"></span>
        <input type="date" id="f-data" value="${esc(f.data)}" aria-label="Data">
      </label>
      ${pares ? blocoPeriodos(f) : `${linhaHora("inicio", f.inicio, "Início")}
      <div class="linha">
        <span class="lbl cresce">Fim <span class="mais1" id="c-mais1" hidden>+1</span></span>
        ${campoHora("f-fim", f.fim, "Fim")}
        <button class="link" data-acao="agora" data-campo="fim">Agora</button>
      </div>`}
      ${pares || !temColunaPausa() ? "" : `<div class="linha">
        <span class="lbl">Pausa (min)</span>
        <div class="seg" role="group" aria-label="Pausa">
          <button data-acao="pausa" data-valor="0" aria-pressed="${!comPausa}">0</button>
          <button data-acao="pausa" data-valor="60" aria-pressed="${!!comPausa}">60</button>
        </div>
      </div>`}
      ${listasDe().map((ls) => `<div class="linha empilhada">
        <span class="lbl">${esc(ls.rotulo)}</span>
        ${campoLista(ls, `f-lista-${ls.col}`, f.listas?.[ls.col], ls.rotulo)}
      </div>`).join("")}
      <div class="linha">
        <input id="f-obs" class="nota" value="${esc(f.obs)}" maxlength="120" placeholder="Observação (opcional, vai para a planilha)" aria-label="Observação">
      </div>
    </div>
    <p class="estado">${f.original ? `Editando o registro de ${curta(f.original)}` : "Novo registro"}</p>
    ${f.original ? '<button class="link perigo" data-acao="excluir">Excluir este dia</button>' : ""}`;
}

export function lerFormulario() {
  form.data = $("#f-data").value;
  form.obs = $("#f-obs").value.trim();
  form.listas = { ...(form.listas || {}) };
  for (const el of document.querySelectorAll('[id^="f-lista-"]')) if (el.value !== NOVO_ITEM) form.listas[el.dataset.col] = el.value;
  if (modoPares()) {
    form.periodos = Array.from({ length: nPares() }, (_, i) => [$(`#f-p${i}-de`).value, $(`#f-p${i}-ate`).value]);
    Object.assign(form, resumoPeriodos(form.periodos), { jantar: false });
    return;
  }
  form.inicio = $("#f-inicio").value;
  form.fim = $("#f-fim").value;
}

export function atualizarCalculo() {
  lerFormulario();
  const min = minutosTrabalhados(form);
  $("#c-horas").textContent = `${fmtHM(min)} h`;
  $("#c-sub").textContent = `${min} min`;
  $("#c-data").textContent = form.data ? dataDe(form.data).toLocaleDateString("pt-BR", { day: "numeric", month: "short", year: "numeric" }) : "—";
  $("#c-mais1").hidden = !viraDia(form);
}

// Ao escolher um dia no calendário: se já há ponto salvo nele, abre para editar; se o ponto é de outro
// cliente, avisa e troca para o layout desse cliente. Sem ponto, os campos ficam em branco para um ponto novo.
export function escolherData(data) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) { atualizarCalculo(); return; }
  lerFormulario();
  const doDia = (c) => dados.registros[chaveRegistro(data, c)];
  const outros = clientesConhecidos().filter((c) => c !== ui.cliente && doDia(c));
  const cliente = doDia(ui.cliente) ? ui.cliente : outros[0];
  const digitou = !form.original && form.alterado && temHorarioDigitado(form);
  if (!cliente) {
    // Dia sem ponto: ponto novo. O que já foi digitado num ponto novo continua; um ponto aberto para edição sai.
    if (form.original) { definirForm(formNovo(data)); render(); } else atualizarCalculo();
    return;
  }
  if (digitou && !confirm(`O dia ${curta(data)} já tem ponto salvo${cliente !== ui.cliente ? ` da ${nomeCliente(cliente)}` : ""}. Abrir esse ponto para editar?\n\nOs horários que você digitou agora serão descartados.`)) {
    // Fica com o que foi digitado, na data escolhida (ao salvar, o app avisa que o dia já tem ponto).
    atualizarCalculo();
    return;
  }
  const anterior = ui.cliente, trocou = cliente !== anterior;
  if (trocou) { ui.cliente = cliente; dados.config.cliente = cliente; salvar(); }
  definirForm({ ...formDe(doDia(cliente)), doCalendario: true });
  render();
  const tambem = clientesConhecidos().filter((c) => c !== cliente && doDia(c)).map((c) => nomeCliente(c));
  if (trocou) {
    // Quem trabalha para dois clientes no mesmo dia pode voltar e lançar o ponto do cliente que estava escolhido.
    const outrosTambem = tambem.filter((n) => n !== nomeCliente(anterior));
    abrirDialogo(`<div class="folha">
        <div class="icone-resultado info"><svg viewBox="0 0 24 24"><path d="M12 11v6M12 7.5h.01"/></svg></div>
        <h2>Ponto da ${esc(nomeCliente(cliente))}</h2>
        <p class="sub-folha" style="color:var(--texto)">O dia ${curta(data)} já tem ponto da ${esc(nomeCliente(cliente))}. O app mudou para o layout da ${esc(nomeCliente(cliente))} e abriu esse ponto para você editar.${outrosTambem.length ? ` Este dia também tem ponto da ${outrosTambem.join(" e da ")}.` : ""}</p>
        <div class="pilha">
          <button class="primario" data-acao="fechar">Entendi</button>
          <button class="secundario" data-acao="novo-no-dia" data-cliente="${esc(anterior)}" data-data="${esc(data)}">Lançar novo ponto da ${esc(nomeCliente(anterior))} neste dia</button>
        </div>
      </div>`);
  } else {
    avisar(`Ponto de ${curta(data)} aberto para editar`);
    if (tambem.length) mostrarInfo("Outro cliente no mesmo dia", `O dia ${curta(data)} também tem ponto da ${tambem.join(" e da ")}. Para vê-lo, escolha o cliente no topo e a data de novo.`);
  }
}

export function salvarRegistro() {
  lerFormulario();
  const registro = gravarRegistro(form);
  if (!registro) return;
  const { data, inicio, fim } = registro;
  const editando = form.original && !form.doCalendario;
  avisar(fim ? `${curta(data)} salvo · ${fmtHM(minutosTrabalhados(registro))} h` : `Início salvo às ${inicio}`);
  // O ponto salvo fica em Registros; a tela volta para hoje (preenchida se hoje já tem ponto).
  if (editando) { definirForm(formNovo()); navegar("registros"); } else abrirHoje();
}
