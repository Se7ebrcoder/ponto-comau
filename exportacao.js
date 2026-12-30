// Geração no navegador. O modelo tem o formato usado na importação do app.
// registros pode ser o mapa salvo ou um array. O mês vai de 1 a 12 e as datas são AAAA-MM-DD.
import { MIME_XLSM, MIME_XLSX, deBase64 } from "./src/nucleo/arquivos.js";
import { MESES, SEMANA, pad, semAcento, dataDe, dataBR } from "./src/nucleo/datas.js";
import { pausaDe, soValidos, minutosTrabalhados, fmtHM, viraDia, periodosDoPonto } from "./src/nucleo/horas.js";
import { doCliente, registrosDoMes, registrosDoPeriodo } from "./src/nucleo/registros.js";
import { conferirColunas } from "./adaptador.js";
import { gerarComPerfil, nomeGerado, ErroGeracao } from "./geracao.js";
import { desenharComprovante } from "./comprovante.js";

// A planilha gerada sai no formato do modelo: .xlsm (com macros) ou .xlsx.
const mimeDe = (r) => (r.extensao === "xlsm" ? MIME_XLSM : MIME_XLSX);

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

function listasParaGerar(modelo, perfil) {
  return Object.fromEntries(perfil.listas.map((ls) => [ls.col, {
    padrao: padraoLista(ls, modelo), extras: confLista(ls, modelo).extras || [],
  }]));
}

// ---------- Planilhas ----------
function nomeConferencia(nome, ano, mes, { de, ate }) {
  const prefixo = `${ano}-${pad(mes)}-`;
  const fimMes = `${prefixo}${pad(new Date(ano, mes, 0).getDate())}`;
  const ini = de > `${prefixo}01` ? de : `${prefixo}01`, fim = ate < fimMes ? ate : fimMes;
  return nome.replace(/(\.\w+)$/, `_conferencia_${ini.slice(8)}a${fim.slice(8)}$1`);
}

async function planilha({ JSZip, modelo }, registros, ano, mes, periodo) {
  const perfil = modelo.ajustes ? aplicarAjustes(modelo.perfil, modelo.ajustes) : modelo.perfil;
  const r = await gerarComPerfil(JSZip, deBase64(modelo.base64), {
    ano, mes, periodo, perfil, zerarVazios: !!modelo.zerarVazios, listas: listasParaGerar(modelo, perfil), registros,
  });
  const nome = nomeGerado(modelo.arquivo, ano, mes, r.extensao);
  const arquivo = new File([r.arquivo], periodo ? nomeConferencia(nome, ano, mes, periodo) : nome, { type: mimeDe(r) });
  return { arquivo, dias: r.dias, totalHoras: r.totalHoras, perfil: r.perfil, naoCalculadas: r.naoCalculadas };
}

// Opções comuns: modelo, registros, cliente (id), variosClientes e agora (função que devolve Date).
// nomeCliente e numeroPares permitem gerar a imagem mesmo sem um modelo atualizado.
// Para gerar planilhas, passe também JSZip.
export async function exportarMes(opcoes) {
  const { registros, cliente, ano, mes } = opcoes;
  const lista = registrosDoMes(registros, cliente, ano, mes);
  const r = await planilha(opcoes, lista, ano, mes);
  const comprovante = await comprovanteMensal(opcoes, lista);
  return { ...r, comprovante, diasRegistrados: lista.length };
}

export async function exportarPeriodo(opcoes) {
  const { registros, cliente, de, ate } = opcoes;
  const lista = registrosDoPeriodo(doCliente(registros, cliente), de, ate);
  if (!lista.length) throw new ErroGeracao(`Não há pontos entre ${dataBR(de)} e ${dataBR(ate)}.`);
  const arquivos = [], conferencias = [];
  let horas = 0, diasLancados = 0;
  // A lista já está ordenada. Só os meses com pontos precisam de planilha.
  for (const chave of new Set(lista.map((r) => r.data.slice(0, 7)))) {
    const [ano, mes] = chave.split("-").map(Number);
    const r = await planilha(opcoes, lista, ano, mes, { de, ate });
    arquivos.push(r.arquivo);
    conferencias.push({ perfil: r.perfil, naoCalculadas: r.naoCalculadas });
    horas += r.totalHoras;
    diasLancados += r.dias;
  }
  const comprovante = await montarComprovante(opcoes, lista, `${dataBR(de)} a ${dataBR(ate)}`,
    `${de.slice(8)}-${de.slice(5, 7)}_a_${ate.slice(8)}-${ate.slice(5, 7)}_${ate.slice(0, 4)}`);
  return { arquivos, comprovante, conferencias, horas, diasLancados };
}

// ---------- Comprovante ----------
export function criarComprovante(opcoes) {
  const { registros, cliente, ano, mes } = opcoes;
  return comprovanteMensal(opcoes, registrosDoMes(registros, cliente, ano, mes));
}

function comprovanteMensal(opcoes, lista) {
  const { ano, mes } = opcoes;
  return montarComprovante(opcoes, lista, `${MESES[mes - 1]} de ${ano}`, `${pad(mes)}_${ano}`);
}

async function montarComprovante(opcoes, lista, tituloBase, sufixo) {
  const { modelo, cliente, variosClientes, numeroPares, nomeCliente } = opcoes;
  const nome = nomeCliente || modelo?.nome || String(cliente || "").toUpperCase();
  const n = modelo?.perfil?.pares?.length || numeroPares || 1;
  const funcionario = modelo?.funcionario || "";
  const lista1 = listasDe(modelo)[0];
  const agora = opcoes.agora();
  const geradoEm = `${agora.toLocaleDateString("pt-BR")} às ${pad(agora.getHours())}:${pad(agora.getMinutes())}`;
  const completos = lista.filter((r) => r.inicio && r.fim);
  const totais = { dias: completos.length, horas: fmtHM(completos.reduce((s, r) => s + minutosTrabalhados(r), 0)) };
  const imagem = n > 1 ? await desenharComprovante({
    // Vários pares: colunas como na planilha (um por par e o total), com o cabeçalho do cliente.
    layout: "periodos", funcionario, titulo: tituloBase, titulosPeriodos: Array.from({ length: n }, (_, i) => rotuloPar(i, modelo).toUpperCase()),
    subtitulo: [nome, modelo?.clienteFinal, modelo?.local].filter(Boolean).join(" · "),
    geradoEm, totais,
    linhas: lista.map((r) => {
      const d = dataDe(r.data);
      return {
        dia: pad(d.getDate()), semana: SEMANA[d.getDay()], mais1: viraDia(r),
        // Como na planilha: cada par na posição em que foi preenchido.
        periodos: soValidos(periodosDoPonto(r, n)).map(([de, ate]) => (de || ate ? `${de || "—"}–${ate || "—"}` : "—")),
        horas: fmtHM(minutosTrabalhados(r)), obs: r.obs || "", semFim: false,
      };
    }),
  }) : await desenharComprovante({
    funcionario,
    titulo: `${tituloBase}${variosClientes ? ` · ${nome}` : ""}`,
    coluna: lista1 ? lista1.rotulo.toUpperCase().slice(0, 18) : "",
    geradoEm, totais,
    linhas: lista.map((r) => {
      const d = dataDe(r.data);
      const v = lista1 ? valorLista(r, lista1) ?? padraoLista(lista1, modelo) : "";
      return {
        dia: pad(d.getDate()), semana: SEMANA[d.getDay()],
        faixa: `${r.inicio || "--:--"} – ${r.fim || "--:--"}`, mais1: viraDia(r),
        pausa: `${pausaDe(r)} min`, horas: fmtHM(minutosTrabalhados(r)), obs: r.obs || "", semFim: !r.fim,
        opcao: v ? rotuloOpcao(lista1, v, modelo) : "—",
      };
    }),
  });
  const primeiro = funcionario.trim().split(/\s+/)[0];
  const partes = ["Comprovante_Horas", primeiro, (variosClientes || n > 1) && nome.replace(/\s+/g, "-"), sufixo].filter(Boolean);
  return new File([imagem], `${partes.join("_")}.png`, { type: "image/png" });
}
