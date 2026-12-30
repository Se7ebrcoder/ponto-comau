// Cálculos de horas dos lançamentos, usados pelo app e pela exportação.
// A leitura e a geração das planilhas ficam em adaptador.js e geracao.js.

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
