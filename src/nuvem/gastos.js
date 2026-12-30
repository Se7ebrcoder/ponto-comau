import { painelGastos } from "./sincronizacao.js";
import { configurarContaGastos, lerGastos, gravarGastos, alterarGasto, lerNota, apagarNotas, travado } from "../dados/gastos.js";

const contaAtual = () => painelGastos()?.funcionario;
configurarContaGastos(contaAtual);

const RPC = "/rest/v1/rpc/", NOTAS = "/storage/v1/object/notas";
const extensoes = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp",
  "image/heic": "heic", "image/heif": "heif", "application/pdf": "pdf" };
const daConta = (g, conta) => !g.conta || g.conta === conta;
const pendente = g => !g.invalido && !travado(g) && (g.excluido || g.enviado !== g.rev);

export function pendenciasGastos() {
  const conta = contaAtual();
  if (!conta) return 0;
  try { return lerGastos().filter(g => daConta(g, conta) && pendente(g)).length; }
  catch { return null; }
}

async function enviar(g, { funcionario, chamar }) {
  const { id, rev, desc, value, date, note, files } = g;
  const caminho = f => [funcionario, id, f.id + "." + extensoes[f.type]].map(encodeURIComponent).join("/");
  if (!g.conta && !alterarGasto(g, { conta: funcionario })) return;

  // O bucket só permite remover uma nota enquanto ela consta do gasto.
  const excluir = [...(g.removidos || []), ...(g.excluido ? [...files, ...(g.notasRemotas || [])] : [])];
  if (excluir.length) {
    await chamar(NOTAS, { prefixes: excluir.map(caminho) }, null, "DELETE");
    if (!alterarGasto(g, { removidos: [] })) return;
  }
  if (g.excluido) {
    await chamar(RPC + "excluir_gasto", { id });
    if (alterarGasto(g, null)) apagarNotas(files);
    return;
  }

  const situacao = await chamar(RPC + "enviar_gasto", { g: { id, rev, desc, value, date, note, files } });
  if (!["p", "a", "r"].includes(situacao)) throw new Error("Situação desconhecida");
  const enviados = g.enviados || [];
  for (const f of files) {
    if (enviados.includes(f.id)) continue;
    const blob = await lerNota(f.id);
    await chamar(NOTAS + "/" + caminho(f), blob, f.type);
    enviados.push(f.id);
    if (!alterarGasto(g, { enviados })) return;
  }
  alterarGasto(g, { enviado: rev, situacao, removidos: [] });
}

async function processar(painel, avisar) {
  const lista = lerGastos().filter(g => daConta(g, painel.funcionario));
  if (!lista.length) return;
  let repetir = false;
  for (const g of lista.filter(pendente)) {
    if (!lerGastos().some(atual => atual.id === g.id && atual.rev === g.rev && pendente(atual))) continue;
    try {
      await enviar(g, painel);
    } catch (e) {
      if (["gasto_travado", "mes_pago"].includes(e.codigo)) {
        const trava = e.codigo === "mes_pago" ? "O mês já foi pago." : "O painel bloqueou este gasto.";
        if (alterarGasto(g, { trava, excluido: false })) avisar(trava + " Alteração não enviada.");
      } else if (e.codigo === "gasto_invalido") {
        if (alterarGasto(g, { invalido: true, excluido: false })) avisar("Gasto inválido. Confira os dados e salve novamente.");
      } else {
        repetir = true;
        if (!e.status || e.status >= 500) break;
      }
    }
  }

  const resposta = await painel.chamar(RPC + "meus_gastos", {});
  const mapa = new Map(resposta.map(x => [x.id, x]));
  const atuais = lerGastos();
  let mudou = false;
  for (const g of atuais) {
    const x = mapa.get(g.id);
    if (!x || g.conta !== painel.funcionario || g.excluido || g.trava ||
        x.revisao !== g.enviado || g.enviado !== g.rev) continue;
    const { situacao, motivo = "", pago_em = "" } = x;
    if (g.situacao !== situacao || g.motivo !== motivo || g.pago_em !== pago_em) {
      Object.assign(g, { situacao, motivo, pago_em });
      mudou = true;
    }
  }
  if (mudou) gravarGastos(atuais);
  return repetir;
}

let envio, novamente, timer, espera = 30000;
export function sincronizarGastos(avisar = () => {}, atualizar = () => {}) {
  clearTimeout(timer);
  if (envio) {
    novamente = true;
    return envio;
  }
  envio = Promise.resolve().then(async () => {
    do {
      novamente = false;
      const painel = painelGastos();
      if (!painel || globalThis.navigator?.onLine === false) return;
      let repetir = true;
      try { repetir = await processar(painel, avisar); }
      catch (e) {
        if (e.name === "QuotaExceededError") avisar("Libere espaço para guardar os dados do painel.");
      }
      atualizar();
      if (!repetir) espera = 30000;
      else if (!novamente && painelGastos()) {
        timer = setTimeout(() => sincronizarGastos(avisar, atualizar), espera);
        espera = Math.min(espera * 2, 600000);
      }
    } while (novamente);
  }).finally(() => { envio = null; });
  return envio;
}
