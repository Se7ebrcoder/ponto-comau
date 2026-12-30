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
