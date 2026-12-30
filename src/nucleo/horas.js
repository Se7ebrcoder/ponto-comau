// Cálculos de horas dos lançamentos, usados pelo app e pela exportação.
// A leitura e a geração das planilhas ficam em adaptador.js e geracao.js.

import { horaOk, pad } from "./datas.js";

const MIN_DIA = 1440;

export const minutosDe = (hhmm) => { const [h, m] = hhmm.split(":").map(Number); return h * 60 + m; };

/**
 * Batidas de um ponto com vários períodos (De/Até): os campos lidos em ordem, pulando os vazios.
 * Os nomes dos períodos não importam: valem os horários preenchidos.
 * Em minutos desde as 00:00 da data do ponto, contados a partir da primeira batida
 * (o que vem antes dela já é do dia seguinte e passa de 1440). 00:00 digitado é meia-noite.
 * Retorna [{ campo, h, m }], com campo = posição na tela.
 */
export function batidasNGC(periodos) {
  const cheias = (periodos || []).flat().map((h, campo) => ({ campo, h })).filter((x) => x.h);
  if (!cheias.length) return [];
  const ini = minutosDe(cheias[0].h);
  return cheias.map(({ campo, h }) => ({ campo, h, m: ini + ((minutosDe(h) - ini + MIN_DIA) % MIN_DIA) }));
}

/**
 * Trechos trabalhados: as batidas formam pares entrada/saída, em ordem.
 * Ex.: De 08:00, 11:00–12:00 e Até 20:00 = 08:00–11:00 e 12:00–20:00 (11 h).
 * Uma batida sem par (a última, quando o total é ímpar) não conta.
 * Retorna [{ i, a, b }], com i = número do par, que é a coluna da planilha.
 */
export function trechosDosPeriodos(periodos) {
  const b = batidasNGC(periodos), pares = [];
  for (let k = 0; k + 1 < b.length; k += 2) pares.push({ i: k / 2, a: b[k].m, b: b[k + 1].m });
  return pares;
}

/** Minutos de pausa de um lançamento: o almoço informado ou a pausa fixa de 60 min. */
export function pausaMinutos(r) {
  if (r.almocoSaida && r.almocoVolta) {
    const m = minutosDe(r.almocoVolta) - minutosDe(r.almocoSaida);
    return m < 0 ? m + MIN_DIA : m;
  }
  return r.jantar ? 60 : 0;
}

// ---------- Cálculos ----------
// Enquanto o almoço está sendo digitado, só vale quando os dois horários estão completos.
export const pausaDe = (r) => pausaMinutos(horaOk(r.almocoSaida) && horaOk(r.almocoVolta) ? r : { jantar: r.jantar });
// Planilha com vários pares de horário (ex.: manhã, tarde e noite): os campos De/Até são batidas em ordem,
// pulando as vazias, que formam pares entrada/saída: De 08:00 no 1º, 11:00–12:00 no 2º e Até 20:00 no 3º
// = 08:00–11:00 e 12:00–20:00 (almoço de 11 a 12). Nenhum campo é obrigatório; o vazio não conta.
// 00:00 digitado é meia-noite. Horário incompleto (digitando) conta como vazio.
export const periodosVazios = (n = 3) => Array.from({ length: n }, () => ["", ""]);
export const soValidos = (periodos) => periodos.map((p) => p.map((h) => (horaOk(h) ? h : "")));
const trechosValidos = (periodos) => trechosDosPeriodos(soValidos(periodos));
export function minutosTrabalhados(r) {
  if (r.periodos) return trechosValidos(r.periodos).reduce((s, { a, b }) => s + (b > a ? b - a : 0), 0);
  if (!horaOk(r.inicio) || !horaOk(r.fim)) return 0;
  let min = minutosDe(r.fim) - minutosDe(r.inicio);
  if (min < 0) min += 1440;
  return Math.max(0, min - pausaDe(r));
}
export const fmtHM = (min) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;
export const viraDia = (r) => (r.periodos ? trechosValidos(r.periodos).some(({ b }) => b > 1440)
  : horaOk(r.inicio) && horaOk(r.fim) && minutosDe(r.fim) < minutosDe(r.inicio));

// Horários de um ponto nos pares da planilha. Pontos de início/almoço/fim viram horários em sequência.
export function periodosDoPonto(r, n) {
  const p = periodosVazios(n);
  if (r.periodos) { r.periodos.forEach((par, i) => { if (i < n) p[i] = [par[0] || "", par[1] || ""]; }); return p; }
  const campos = [r.inicio, ...(horaOk(r.almocoSaida) ? [r.almocoSaida, r.almocoVolta || ""] : []), r.fim].map((h) => h || "");
  campos.forEach((h, k) => { if (k < 2 * n) p[k >> 1][k % 2] = h; });
  return p;
}

// Pares entrada/saída em texto ("08:00–11:00"), mais a batida sem par, se houver.
export function paresDoPonto(periodos) {
  const b = batidasNGC(soValidos(periodos)), pares = [];
  for (let k = 0; k < b.length; k += 2) pares.push({ de: b[k].h, ate: b[k + 1]?.h || "" });
  return pares;
}
// Início e fim de um ponto com vários pares (lista e sobreposição): da primeira batida à última saída.
// Sem nenhum par, a única batida. Esse ponto nunca fica "sem fim".
export function resumoPeriodos(periodos) {
  const pares = paresDoPonto(periodos), completos = pares.filter((p) => p.ate);
  const inicio = pares[0]?.de || "";
  return { inicio, fim: completos.at(-1)?.ate || inicio };
}
export const textoPeriodos = (r) => paresDoPonto(r.periodos || []).map(({ de, ate }) => `${de}–${ate || "--:--"}`).join(" · ");

export function validarTurno(v) {
  if (!v.inicio) return "Informe o horário de início.";
  if (!horaOk(v.inicio)) return `Horário de início inválido ("${v.inicio}"). Digite no formato hh:mm, ex.: 14:35.`;
  if (v.fim && !horaOk(v.fim)) return `Horário de fim inválido ("${v.fim}"). Digite no formato hh:mm, ex.: 23:30.`;
  if (v.fim && v.fim === v.inicio) return "Início e fim não podem ser iguais.";
  if (v.fim && v.jantar && minutosTrabalhados({ ...v, jantar: false }) <= 60) return "O turno tem 1h ou menos: use pausa 0 ou corrija os horários.";
  return validarAlmoco(v);
}

// Vários pares: nenhum campo é obrigatório (o vazio não conta). Basta um horário preenchido;
// as batidas precisam seguir em ordem ao longo do turno (pode passar da meia-noite, até 24 h).
export function validarPeriodos(periodos, rotuloPar) {
  const campo = (i) => `"${i % 2 ? "Até" : "De"}" (${rotuloPar(i >> 1)})`;
  for (let i = 0; i < periodos.length; i++) {
    const [de, ate] = periodos[i];
    if (de && !horaOk(de)) return `Horário ${campo(2 * i)} inválido ("${de}"). Digite no formato hh:mm, ex.: 08:00.`;
    if (ate && !horaOk(ate)) return `Horário ${campo(2 * i + 1)} inválido ("${ate}"). Digite no formato hh:mm, ex.: 12:00.`;
  }
  const b = batidasNGC(periodos);
  if (!b.length) return "Preencha pelo menos um horário.";
  for (let k = 1; k < b.length; k++) {
    // Saída igual à entrada não vale; entre uma saída e a próxima entrada, pode (intervalo zero).
    if (b[k].m < b[k - 1].m || (k % 2 === 1 && b[k].m === b[k - 1].m))
      return `Os horários precisam seguir em ordem: o ${campo(b[k].campo)} (${b[k].h}) está antes ou igual ao ${campo(b[k - 1].campo)} (${b[k - 1].h}).`;
  }
  return "";
}

// Intervalo do turno em minutos absolutos, para comparar pontos de datas diferentes.
function intervaloDoTurno(r) {
  const [a, m, d] = r.data.split("-").map(Number);
  const base = Date.UTC(a, m - 1, d) / 60000;
  let fim = minutosDe(r.fim);
  if (fim < minutosDe(r.inicio)) fim += 1440;
  return [base + minutosDe(r.inicio), base + fim];
}

export function pontoSobreposto(v, registros, cliente) {
  if (!v.fim) return null;
  const [ini, fim] = intervaloDoTurno(v);
  return Object.values(registros).find((r) => {
    if (r.cliente === cliente || !horaOk(r.inicio) || !horaOk(r.fim)) return false;
    const [a, b] = intervaloDoTurno(r);
    return ini < b && a < fim;
  });
}

function validarAlmoco({ inicio, fim, almocoSaida: saida, almocoVolta: volta }) {
  if (saida && !horaOk(saida)) return `Saída do almoço inválida ("${saida}"). Digite no formato hh:mm, ex.: 12:00.`;
  if (volta && !horaOk(volta)) return `Volta do almoço inválida ("${volta}"). Digite no formato hh:mm, ex.: 13:00.`;
  if (volta && !saida) return "Informe a saída do almoço.";
  if (saida && !volta && fim) return "Informe a volta do almoço.";
  if (!saida || !volta) return "";
  const rel = (h) => (minutosDe(h) - minutosDe(inicio) + 1440) % 1440;
  if (rel(saida) === 0 || rel(volta) <= rel(saida) || (fim && rel(volta) >= rel(fim)))
    return "O almoço precisa ficar dentro do turno: depois do início e antes do fim.";
  return "";
}

export function temHorarioDigitado(f) {
  return [f.inicio, f.fim, f.almocoSaida, f.almocoVolta, ...(f.periodos || []).flat()].some(Boolean);
}
