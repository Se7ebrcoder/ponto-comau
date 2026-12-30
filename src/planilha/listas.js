import { semAcento } from "../nucleo/datas.js";
import { conferirColunas } from "./adaptador.js";

// ---------- Perfil e listas ----------
// Colunas escolhidas pelo usuário na confirmação, por cima do que o detector achou.
export function aplicarAjustes(original, ajustes = {}) {
  const perfil = structuredClone(original);
  if (ajustes.pares?.length === perfil.pares.length) ajustes.pares.forEach((a, i) => { Object.assign(perfil.pares[i], a); });
  if ("pausa" in ajustes && perfil.pares.length === 1) perfil.pausa = ajustes.pausa;
  if ("observacao" in ajustes) perfil.observacao = ajustes.observacao;
  conferirColunas(perfil);
  return perfil;
}

export const rotuloPar = (i, modelo) => modelo?.perfil?.pares?.[i]?.rotulo || `${i + 1}º horário`;
// Listas do ponto (centro de custo, commessa, canteiro...): as que têm opções ou lugar na planilha para itens novos.
export const listasDe = (modelo) => (modelo?.perfil?.listas || []).filter((ls) => ls.opcoes?.length || ls.origem);
export const confLista = (ls, modelo) => modelo?.listas?.[ls.col] || {};
export function opcoesLista(ls, modelo) {
  const todas = [...ls.opcoes.map((c) => ({ codigo: c, linha: ls.descricoes?.[c] || "" })), ...(confLista(ls, modelo).extras || [])];
  return todas.filter((x, i) => todas.findIndex((y) => y.codigo === x.codigo) === i);
}
export function rotuloOpcao(ls, codigo, modelo) {
  const o = opcoesLista(ls, modelo).find((x) => x.codigo === String(codigo));
  return o?.linha ? `${o.codigo} – ${o.linha}` : String(codigo).trim();
}
export const padraoLista = (ls, modelo) => confLista(ls, modelo).padrao ?? ls.maisUsado ?? "";
// Valor de uma lista num ponto: o escolhido; nos pontos antigos, o centro de custo ou a commessa.
export function valorLista(r, ls) {
  if (r.listas && ls.col in r.listas) return r.listas[ls.col];
  const rot = semAcento(ls.rotulo);
  if (/commessa|comessa/.test(rot) && r.commessa !== undefined) return String(r.commessa);
  if (/centro|projeto/.test(rot) && r.centro) return r.centro;
  return undefined;
}

export function listasParaGerar(modelo, perfil) {
  return Object.fromEntries(perfil.listas.map((ls) => [ls.col, {
    padrao: padraoLista(ls, modelo), extras: confLista(ls, modelo).extras || [],
  }]));
}
