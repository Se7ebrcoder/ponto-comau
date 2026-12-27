// Geração da planilha a partir do perfil do adaptador: grava os pontos nas colunas descobertas,
// mantém fórmulas e formatação do modelo e recalcula os valores das fórmulas.
import { analisarFormula, avaliar, NaoSuportado } from "./formulas.js";

/**
 * Recalcula todas as fórmulas de um mapa de células ({ v, f }) e devolve os valores novos.
 * Fórmula com função não suportada fica de fora (naoSuportadas: ref -> motivo); quem depende dela também.
 */
export function recalcular(celulas) {
  const valores = new Map(), naoSuportadas = new Map(), arvores = new Map();
  const visitando = new Set();
  const valor = (ref) => {
    const c = celulas.get(ref);
    if (!c) return null;
    if (typeof c.f !== "string") return c.v ?? null;
    if (valores.has(ref)) return valores.get(ref);
    if (naoSuportadas.has(ref)) throw new NaoSuportado(naoSuportadas.get(ref));
    if (visitando.has(ref)) throw new NaoSuportado("referência circular");
    visitando.add(ref);
    try {
      let arv = arvores.get(c.f);
      if (!arv) { arv = analisarFormula(c.f); arvores.set(c.f, arv); }
      // Fórmula que só aponta para célula vazia mostra 0 no Excel.
      const r = avaliar(arv, { valor });
      const v = r === null ? 0 : r;
      valores.set(ref, v);
      return v;
    } catch (e) {
      if (!(e instanceof NaoSuportado)) throw e;
      naoSuportadas.set(ref, e.message);
      throw e;
    } finally { visitando.delete(ref); }
  };
  for (const [ref, c] of celulas) {
    if (typeof c.f !== "string" || valores.has(ref) || naoSuportadas.has(ref)) continue;
    try { valor(ref); } catch (e) { if (!(e instanceof NaoSuportado)) throw e; }
  }
  return { valores, naoSuportadas };
}
