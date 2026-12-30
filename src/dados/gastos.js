export const CHAVE_GASTOS = "ponto-comau.gastos";
export const novoId = () => crypto.randomUUID().replaceAll("-", "").slice(0, 24);
export const travado = g => !!(g.trava || g.situacao === "a" || g.pago_em);
export const reais = valor => valor.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
export const total = lista => lista.reduce((s, g) => s + Math.round(g.value * 100), 0) / 100;
export const plural = (n, um, varios) => n + " " + (n === 1 ? um : varios);

let contaAtual = () => undefined;
export function configurarContaGastos(obterConta) {
  contaAtual = obterConta;
}

export function lerGastos() {
  const lista = JSON.parse(localStorage.getItem(CHAVE_GASTOS) ?? "[]");
  if (!Array.isArray(lista)) throw new Error("Dados de gastos inválidos");
  return lista;
}

export function gastosVisiveis() {
  const conta = contaAtual();
  try { return lerGastos().filter(g => !g.excluido && (!conta || !g.conta || g.conta === conta)); }
  catch { return []; } // A falta de armazenamento não impede abrir o restante do app.
}

export function gravarGastos(lista) {
  localStorage.setItem(CHAVE_GASTOS, JSON.stringify(lista));
}

// Uma resposta atrasada não pode desfazer uma edição ou exclusão local.
export function alterarGasto(g, mudancas) {
  const lista = lerGastos();
  const i = lista.findIndex(x => x.id === g.id && x.rev === g.rev);
  if (i < 0) return false;
  if (mudancas) Object.assign(lista[i], mudancas);
  else lista.splice(i, 1);
  gravarGastos(lista);
  return true;
}

export function salvarGasto(anterior, dados) {
  const lista = lerGastos();
  const i = lista.findIndex(g => g.id === anterior?.id);
  const atual = lista[i], conta = contaAtual();
  if (anterior && (!atual || atual.rev !== anterior.rev || atual.excluido || travado(atual) ||
      (conta && atual.conta && conta !== atual.conta))) return false;
  const removidos = atual?.files.filter(f => !dados?.files.some(x => x.id === f.id)) ?? [];
  if (dados) {
    const gasto = { ...dados, id: atual?.id ?? novoId(), rev: novoId(), conta: atual?.conta || conta };
    if (atual?.conta) {
      gasto.removidos = [...(atual.removidos || []), ...(atual.notasRemotas || []), ...removidos];
      gasto.enviados = atual.enviados?.filter(id => dados.files.some(f => f.id === id));
    }
    if (atual) lista[i] = gasto;
    else lista.push(gasto);
  } else if (atual.conta) {
    // Manter os comprovantes até o servidor confirmar a exclusão.
    atual.excluido = true;
    atual.rev = novoId();
    delete atual.invalido;
  } else lista.splice(i, 1);
  gravarGastos(lista);
  if (dados || !atual.conta) apagarNotas(removidos);
  return true;
}

async function transacao(modo, executar) {
  const banco = await new Promise((resolve, reject) => {
    const pedido = indexedDB.open("ponto-comau", 1);
    pedido.onupgradeneeded = () => pedido.result.createObjectStore("comprovantes");
    pedido.onerror = () => reject(pedido.error);
    pedido.onsuccess = () => resolve(pedido.result);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = banco.transaction("comprovantes", modo);
      tx.onabort = () => reject(tx.error);
      const pedido = executar(tx.objectStore("comprovantes"));
      tx.oncomplete = () => resolve(pedido?.result);
    });
  } finally { banco.close(); }
}

export const guardarNotas = notas => transacao("readwrite", store => {
  for (const [id, blob] of notas) store.put(blob, id);
});
export async function lerNota(id) {
  const blob = await transacao("readonly", store => store.get(id));
  if (!blob) throw new Error("Comprovante ausente");
  return blob;
}

export function apagarNotas(arquivos) {
  if (arquivos.length) transacao("readwrite", store => arquivos.forEach(f => store.delete(f.id)))
    .catch(() => {}); // A falta de acesso ao banco não desfaz uma exclusão já confirmada.
}
