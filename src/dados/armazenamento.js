import { semAcento } from "../nucleo/datas.js";
import { resumoPeriodos } from "../nucleo/horas.js";

export const CHAVE = "ponto-comau.v1";
const CHAVE_MODELO = "ponto-comau.modelo";
// Um modelo de planilha por cliente. A COMAU fica na chave antiga; os outros em "ponto-comau.modelo-<id>"
// (GME e NGC já eram assim). Clientes novos ganham um id próprio ao importar a planilha.
export const chaveModelo = (id) => (id === "comau" ? CHAVE_MODELO : `${CHAVE_MODELO}-${id}`);
export const NOMES_ANTIGOS = { comau: "COMAU", gme: "GME", ngc: "NGC" };
export const CHAVE_TEMA = "ponto-comau.tema";

export const CHAVE_BOAS_VINDAS = "ponto-comau.boas-vindas";

export const CHAVE_ATUALIZANDO = "ponto-comau.atualizando";

// ---------- Armazenamento local ----------
export const PADRAO = { registros: {}, config: { jantarPadrao: true, ultimoBackup: null, lembreteBackup: null, alteradoEm: null, pastaBackup: null, pastaFalhou: false } };

// Cada cliente tem seus pontos: o mesmo dia pode ter um ponto de cada cliente.
export function chaveRegistro(data, cliente) { return cliente && cliente !== "comau" ? `${data}#${cliente}` : data; }

// Pontos antigos não têm cliente: períodos indicam NGC; almoço ou commessa, GME; os demais são da COMAU.
export function normalizarRegistros(registros) {
  const saida = {};
  for (const { taxa, ...r } of Object.values(registros)) {
    const cliente = r.cliente || (r.periodos ? "ngc" : r.almocoSaida || r.commessa ? "gme" : "comau");
    // NGC: pontos salvos antes sem o Até deixam de ficar "sem fim".
    saida[chaveRegistro(r.data, cliente)] = { ...r, cliente, ...(r.periodos ? resumoPeriodos(r.periodos) : {}) };
  }
  return saida;
}

// O valor hora foi removido do app (gerava conflito entre os funcionários): nenhum preço fica guardado.
function semPreco(config) {
  const { taxaPadrao, taxaPadraoGME, taxaPadraoNGC, ...resto } = config;
  return resto;
}

export function carregar() {
  try {
    const salvo = JSON.parse(localStorage.getItem(CHAVE));
    if (salvo && salvo.registros) return { registros: normalizarRegistros(salvo.registros), config: semPreco({ ...PADRAO.config, ...salvo.config }) };
  } catch { /* sem dados ou armazenamento bloqueado */ }
  return structuredClone(PADRAO);
}

export function carregarModelos() {
  const m = {};
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k !== CHAVE_MODELO && !k.startsWith(`${CHAVE_MODELO}-`)) continue;
      const id = k === CHAVE_MODELO ? "comau" : k.slice(CHAVE_MODELO.length + 1);
      try { const v = JSON.parse(localStorage.getItem(k)); if (v?.base64) m[id] = v; } catch { /* modelo corrompido: ignora */ }
    }
  } catch { /* armazenamento bloqueado */ }
  // Antes havia um modelo só, guardado sempre na mesma chave, que podia ser o da GME.
  if (m.comau && !m.comau.perfil && /gme/i.test(m.comau.arquivo || "")) {
    m.gme = m.gme || m.comau;
    delete m.comau;
    try { localStorage.setItem(chaveModelo("gme"), JSON.stringify(m.gme)); localStorage.removeItem(CHAVE_MODELO); } catch { /* tenta de novo na próxima abertura */ }
  }
  return m;
}

export function guardarDados(dados) {
  localStorage.setItem(CHAVE, JSON.stringify(dados));
}

export function gravarModelo(id, m) {
  localStorage.setItem(chaveModelo(id), JSON.stringify(m));
}

export function apagarModelo(id) {
  localStorage.removeItem(chaveModelo(id));
}

// ---------- Layout do ponto: vem do perfil da planilha do cliente (adaptador) ----------
const perfilDe = (modelos, id) => modelos[id]?.perfil || null;
// Sem perfil (modelo antigo ainda sendo analisado): GME e NGC têm três pares; os demais, início e fim.
export const nPares = (modelos, id) => perfilDe(modelos, id)?.pares?.length || (id === "gme" || id === "ngc" ? 3 : 1);
export const modoPares = (modelos, id) => nPares(modelos, id) > 1;
export const temColunaPausa = (modelos, id) => (perfilDe(modelos, id) ? !!perfilDe(modelos, id).pausa : !modoPares(modelos, id));

// Modelos guardados antes do adaptador: o app analisa o arquivo guardado uma vez e passa a usar o perfil.
// Os padrões e itens adicionados (centro de custo da COMAU, commessa da GME) vão para a lista certa.
export function migrarListas(id, perfil, c) {
  const out = {};
  for (const ls of perfil.listas) {
    const rot = semAcento(ls.rotulo);
    if (/centro|projeto/.test(rot) && (id === "comau" || c.centrosExtras?.length) && !out.centro)
      out[ls.col] = { padrao: c.centroPadrao || undefined, extras: (c.centrosExtras || []).map((x) => ({ codigo: x, linha: "" })) };
    if (/commessa|comessa/.test(rot))
      out[ls.col] = { padrao: c.commessaPadrao || undefined, extras: c.commessasExtras || [] };
  }
  return out;
}
