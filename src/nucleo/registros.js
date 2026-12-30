import { pad } from "./datas.js";

// ---------- Seleção dos pontos ----------
export const doCliente = (registros, cliente) => Object.values(registros).filter((r) => r.cliente === cliente);

export function registrosDoMes(registros, cliente, ano, mes) {
  const prefixo = `${ano}-${pad(mes)}-`;
  return doCliente(registros, cliente)
    .filter((r) => r.data.startsWith(prefixo))
    .sort((a, b) => a.data.localeCompare(b.data));
}

export function registrosDoPeriodo(registros, de, ate) {
  return Object.values(registros).filter((r) => r.data >= de && r.data <= ate)
    .sort((a, b) => a.data.localeCompare(b.data));
}
