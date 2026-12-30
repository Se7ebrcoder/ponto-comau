import { chaveRegistro } from "../dados/armazenamento.js";
import {
  dados, ui, formDe, formNovo, rotuloPar, temColunaPausa, render, gravarRegistro, excluirRegistro,
} from "../estado.js";
import { chaveData, dataExtensa, horaAgora } from "../nucleo/datas.js";
import {
  paresDoPonto, pausaMinutos, fmtHM, minutosTrabalhados, minutosDe, resumoPeriodos, temHorarioDigitado,
} from "../nucleo/horas.js";
import { avisar } from "../ui/dialogos.js";
import { campoHora, esc, cap, $ } from "../ui/dom.js";

// ---------- Tela: Início ----------
let timerRelogio;
export function pararRelogio() { clearTimeout(timerRelogio); }

function pontoDeHoje(agora) {
  const data = chaveData(agora);
  const salvo = dados.registros[chaveRegistro(data, ui.cliente)];
  const f = salvo ? formDe(salvo) : formNovo(data);
  // Pausa escolhida na tela Início antes da primeira batida do dia.
  if (!salvo && ui.pausaHoje?.data === data) f.jantar = ui.pausaHoje.jantar;
  return f;
}

function proximaBatida(f) {
  if (f.periodos) return f.periodos.flat().findIndex((h) => !h);
  return !f.inicio ? 0 : !f.fim ? 1 : -1;
}

function entradaAberta(f) {
  if (!f.periodos) return f.fim ? "" : f.inicio;
  const ultimo = paresDoPonto(f.periodos).at(-1);
  return ultimo && !ultimo.ate ? ultimo.de : "";
}

// A batida rápida sempre pertence a hoje. Um turno ainda aberto de ontem
// pode ser concluído no formulário da data original, inclusive após a meia-noite.
function atalhoTurnoAnterior(agora) {
  const ontem = new Date(agora);
  ontem.setDate(ontem.getDate() - 1);
  const data = chaveData(ontem);
  const ponto = dados.registros[chaveRegistro(data, ui.cliente)];
  if (!ponto || !entradaAberta(ponto)) return "";
  return `<button class="link encostado" data-acao="editar" data-data="${data}">Concluir ponto de ontem</button>`;
}

export function telaInicio() {
  const agora = new Date();
  const f = pontoDeHoje(agora);
  const proxima = proximaBatida(f);
  const rotulos = f.periodos ? ["entrada", "saída"] : ["início", "fim"];
  const pausa = f.periodos ? 0 : pausaMinutos(f);
  const entrada = entradaAberta(f);
  const situacao = !f.original ? "Nenhum ponto hoje" : entrada ? "" : `Hoje: ${fmtHM(minutosTrabalhados(f))} h registradas`;
  // As caixas aceitam digitação: o horário é salvo ao sair do campo.
  const campo = (nome, id, hora) => `<label class="hora-hoje"><dt>${nome}</dt><dd>${campoHora(id, hora || "", nome)}</dd></label>`;
  const campos = f.periodos ? f.periodos.map(([de, ate], i) => `
      <div class="par-hoje"><dt>${esc(rotuloPar(i))}</dt><dd>${campoHora(`h-p${i}-0`, de || "", `${rotuloPar(i)}: de`)}</dd><dd>${campoHora(`h-p${i}-1`, ate || "", `${rotuloPar(i)}: até`)}</dd></div>`).join("")
    : campo("Início", "h-inicio", f.inicio) + campo("Fim", "h-fim", f.fim);
  return `<section class="inicio" aria-label="Início" data-data="${f.data}">
    <div class="mostrador" aria-hidden="true">
      <div class="disco">
        <svg viewBox="0 0 100 100"></svg>
        <img src="icons/logo.jpg" alt="">
      </div>
    </div>
    <div class="relogio" aria-live="off">
      <time id="hora-atual"></time>
      <span>${cap(dataExtensa(agora))}</span>
    </div>
    <div class="ponto-hoje">
      <div class="situacao num ${entrada ? "andamento" : f.original ? "concluido" : ""}" data-entrada="${esc(entrada)}">${situacao}</div>
      <dl class="horas-hoje num">${campos}</dl>
      <div class="pausa-hoje">
        ${!f.periodos && temColunaPausa() ? `<div class="escolha-pausa">
          <span>Pausa (min)</span>
          <div class="seg" role="group" aria-label="Pausa">
            <button data-acao="pausa-hoje" data-valor="0" aria-pressed="${!pausa}">0</button>
            <button data-acao="pausa-hoje" data-valor="60" aria-pressed="${!!pausa}">60</button>
          </div>
        </div>` : `<span>${pausa ? `Pausa de ${pausa} min` : "Sem pausa"}</span>`}
        ${f.original ? '<button class="link" data-acao="limpar-hoje">Limpar</button>' : atalhoTurnoAnterior(agora)}
      </div>
      ${proxima < 0 ? '<div class="salvo">Ponto salvo</div>' :
        `<button class="primario" data-acao="marcar">Marcar ${rotulos[proxima % 2]} agora</button>`}
      <button class="link detalhes" data-acao="detalhes">Preencher com detalhes</button>
    </div>
  </section>`;
}

export function atualizarRelogio() {
  clearTimeout(timerRelogio);
  if (ui.aba !== "inicio" || document.hidden) return;
  const agora = new Date();
  if ($(".inicio").dataset.data !== chaveData(agora)) return render();
  const minuto = agora.getMinutes();
  const hora = Math.floor((agora.getHours() % 12) * 5 + minuto / 12);
  $(".disco svg").innerHTML = Array.from({ length: 60 }, (_, i) => {
    const classe = i === hora ? "ponteiro" : i <= minuto ? "passou" : "";
    return `<line class="${classe}" x1="50" x2="50" y1="1.2" y2="${i % 5 ? 4 : 5.5}" transform="rotate(${i * 6} 50 50)"/>`;
  }).join("");
  $("#hora-atual").textContent = horaAgora(agora);
  const situacao = $(".situacao");
  const entrada = situacao.dataset.entrada;
  if (entrada) {
    const minutos = minutosDe(horaAgora(agora)) - minutosDe(entrada);
    situacao.textContent = minutos < 0 ? `Início às ${entrada}` : `Em andamento há ${fmtHM(minutos)}`;
  }
  timerRelogio = setTimeout(atualizarRelogio, 60000 - Date.now() % 60000);
}

export function escolherPausaHoje(jantar) {
  const agora = new Date();
  const f = pontoDeHoje(agora);
  if (f.data !== $(".inicio").dataset.data) return render();
  if (!f.original) { ui.pausaHoje = { data: f.data, jantar }; return render(); }
  if (f.jantar === jantar && !f.almocoSaida) return;
  Object.assign(f, { jantar, almocoSaida: "", almocoVolta: "" });
  if (gravarRegistro(f)) { avisar(jantar ? "Pausa de 60 min salva" : "Sem pausa"); render(); }
}

// Horário digitado numa caixa da tela Início: grava o ponto de hoje.
// Roda fora do evento "change": ele pode disparar no meio de um redesenho (o campo perde o foco ao sair da tela).
export function salvarHoraHoje(id, valor, dataTela) {
  const agora = new Date();
  const f = pontoDeHoje(agora);
  if (f.data !== dataTela) return render();
  valor = valor.trim();
  const par = /^h-p(\d+)-([01])$/.exec(id);
  if (par) {
    if (!f.periodos?.[+par[1]]) return render();
    if (f.periodos[+par[1]][+par[2]] === valor) return;
    f.periodos[+par[1]][+par[2]] = valor;
    Object.assign(f, resumoPeriodos(f.periodos), { jantar: false });
  } else {
    const nome = id === "h-inicio" ? "inicio" : "fim";
    if ((f[nome] || "") === valor) return;
    f[nome] = valor;
  }
  // Excluir só com a tela Início aberta: excluirRegistro decide o dia pela tela atual.
  if (!temHorarioDigitado(f)) return f.original && ui.aba === "inicio" ? excluirRegistro() : render();
  // Redesenha depois que o foco chegar ao próximo campo, para não interromper a digitação.
  const foco = document.activeElement?.id;
  if (gravarRegistro(f)) avisar(f.fim || f.periodos ? "Ponto salvo" : `Início salvo às ${f.inicio}`);
  render();
  if (foco?.startsWith("h-")) $(`#${foco}`)?.focus();
}

export function marcarAgora() {
  const agora = new Date();
  const f = pontoDeHoje(agora);
  const campo = proximaBatida(f);
  if (f.data !== $(".inicio").dataset.data || campo < 0) return render();
  const hora = horaAgora(agora);
  if (f.periodos) {
    f.periodos[Math.floor(campo / 2)][campo % 2] = hora;
    Object.assign(f, resumoPeriodos(f.periodos), { jantar: false });
  } else if (campo === 0) f.inicio = hora;
  else f.fim = hora;
  if (gravarRegistro(f)) render();
}
