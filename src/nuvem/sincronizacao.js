import { deBase64, MIME_XLSM, MIME_XLSX } from "../nucleo/arquivos.js";

const SUPABASE_URL = "https://wspdbjcifnydhnqzlmok.supabase.co";
const SUPABASE_CHAVE_PUBLICA = "sb_publishable_Kgz-ke0GdwH4cJFf10HRHQ_DiQdsl8t";
const PAINEL = "ponto-comau.painel", ENVIADO = "ponto-comau.enviado", FILA = "ponto-comau.fila";
const LOGIN = "/auth/v1/token?grant_type=password";
const REFAZER_VERIFICACAO = "Refaça a verificação de segurança e tente de novo.";
const DESATIVADO = "Seu cadastro no painel está desativado.";
const REVOGADO = "Este celular foi desconectado do painel. Peça uma chave nova ao responsável.";
const SEM_REDE = "Não foi possível acessar o painel. Confira a conexão e tente novamente.";
const SEM_ESPACO = "Não foi possível guardar as alterações do painel. Confira o espaço livre no aparelho.";
const ESPERAS = [30000, 120000, 600000];

const ler = chave => JSON.parse(localStorage.getItem(chave)) || {};
const gravar = (chave, valor) => localStorage.setItem(chave, JSON.stringify(valor));
let sessao = {}, enviado = {}, fila = {}, itens = {};
let aviso = "", notificar = () => {};
let envio, timer, tentativa = 0, mudouDuranteEnvio = false;
let ultimaMudanca = 0;
try {
  sessao = ler(PAINEL);
  enviado = ler(ENVIADO);
  fila = ler(FILA);
} catch { aviso = SEM_ESPACO; }

export function aoMudarPainel(callback) {
  notificar = callback;
}

export function estadoPainel() {
  return {
    conectado: !!sessao.access_token, nome: sessao.nome, ultimo_envio: sessao.ultimo_envio,
    pendentes: Object.keys(fila).length, enviando: !!envio,
    mensagem: sessao.motivo || aviso || (Object.keys(sessao.invalidos || {}).length
      ? "O painel recusou algumas alterações. Confira os pontos e as planilhas pendentes." : ""),
  };
}

export function normalizarChave(valor) {
  const chave = valor.replace(/[\s-]/g, "").toUpperCase();
  if (!/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{16}$/.test(chave))
    throw new Error("Confira a chave: são 16 letras e números.");
  return chave;
}

export async function emailTecnico(chave) {
  const bytes = new TextEncoder().encode("ponto-automisa:" + normalizarChave(chave));
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash, 0, 16), b => b.toString(16).padStart(2, "0")).join("") + "@funcionario.invalid";
}

class ErroHttp extends Error {
  constructor(status) {
    super(SEM_REDE);
    this.status = status;
  }
}

async function requisicao(caminho, corpo, token, tipo, signal, metodo = "POST") {
  const headers = { apikey: SUPABASE_CHAVE_PUBLICA, "Content-Type": tipo || "application/json" };
  if (token) headers.Authorization = "Bearer " + token;
  if (tipo) headers["x-upsert"] = "true";
  const resposta = await fetch(SUPABASE_URL + caminho, {
    method: metodo, headers, body: tipo ? corpo : JSON.stringify(corpo), signal, redirect: "error",
  });
  if (!resposta.ok) {
    const erro = new ErroHttp(resposta.status);
    try {
      const detalhe = await resposta.json();
      erro.codigo = detalhe.message;
      if (caminho === LOGIN) {
        erro.captcha = [detalhe.message, detalhe.msg, detalhe.error_code, detalhe.error_description, detalhe.error]
          .some(texto => /captcha/i.test(texto));
      }
    } catch { /* resposta sem JSON */ }
    throw erro;
  }
  if (!tipo && metodo !== "DELETE") return resposta.json();
}

function tokens({ access_token, refresh_token, expires_in }) {
  if (!access_token || !refresh_token || !Number.isFinite(expires_in)) throw new Error(SEM_REDE);
  return { access_token, refresh_token, expira_em: Date.now() + expires_in * 1000 };
}

function interromper(motivo) {
  delete sessao.access_token;
  delete sessao.refresh_token;
  delete sessao.expira_em;
  sessao.motivo = motivo;
  clearTimeout(timer);
  gravar(PAINEL, sessao);
  notificar();
}

// Pontos e gastos podem detectar a mesma expiração ao mesmo tempo.
const renovacoes = new WeakMap();
function renovar(s) {
  if (!renovacoes.has(s)) renovacoes.set(s, renovarToken(s).finally(() => renovacoes.delete(s)));
  return renovacoes.get(s);
}

async function renovarToken(s) {
  try {
    const resposta = await requisicao("/auth/v1/token?grant_type=refresh_token", { refresh_token: s.refresh_token }, null, null, s.signal);
    verificarSessao(s);
    Object.assign(s, tokens(resposta));
    if (s === sessao) gravar(PAINEL, s);
  } catch (e) {
    verificarSessao(s);
    if ([400, 401].includes(e.status)) {
      interromper(REVOGADO);
      throw new Error(REVOGADO);
    }
    if (e.status === 403 && s === sessao) interromper(DESATIVADO);
    throw e;
  }
}

async function autenticado(s, caminho, corpo, tipo, metodo, gasto = false) {
  verificarSessao(s);
  if (s.expira_em - Date.now() < 60000) await renovar(s);
  for (let i = 0; i < 2; i++) {
    verificarSessao(s);
    const token = s.access_token;
    let resultado;
    try {
      resultado = await requisicao(caminho, corpo, token, tipo, s.signal, metodo);
    } catch (e) {
      verificarSessao(s);
      if (e.status === 403 && s === sessao && !gasto) interromper(DESATIVADO);
      if (e.status !== 401 || i) throw e;
      if (s.access_token === token) await renovar(s);
      continue;
    }
    verificarSessao(s);
    return resultado;
  }
}

// Cada passagem pela fila fica vinculada à sessão que a iniciou.
export function painelGastos() {
  const s = sessao;
  if (!s.access_token || !s.funcionario_id) return null;
  return {
    funcionario: s.funcionario_id,
    chamar: (caminho, corpo, tipo, metodo) => autenticado(s, caminho, corpo, tipo, metodo, true),
  };
}

export async function conectar(valor, dados, modelos, signal, captcha) {
  const password = normalizarChave(valor);
  if (typeof captcha !== "string" || !captcha.trim()) throw new Error(REFAZER_VERIFICACAO);
  if (Date.now() < sessao.bloqueadoAte) throw new Error("Aguarde 30 segundos antes de tentar novamente.");
  let login, cadastro;
  try {
    const email = await emailTecnico(password);
    const corpo = { email, password, gotrue_meta_security: { captcha_token: captcha } };
    login = { ...tokens(await requisicao(LOGIN, corpo, null, null, signal)), login: true, signal };
    [cadastro] = await autenticado(login, "/rest/v1/rpc/meu_cadastro", {});
    signal?.throwIfAborted();
  } catch (e) {
    if (signal?.aborted || e.message === REVOGADO) throw e;
    if (e.captcha) throw new Error(REFAZER_VERIFICACAO);
    if (!login && e.status === 400) {
      sessao.erros = (sessao.erros || 0) + 1;
      if (sessao.erros >= 5) {
        sessao.bloqueadoAte = Date.now() + 30000;
        sessao.erros = 0;
      }
      gravar(PAINEL, sessao);
      throw new Error("Chave não reconhecida. Confira com o responsável pelo painel.");
    }
    if (e.status !== 403) throw new Error(SEM_REDE);
  }
  if (!cadastro) {
    interromper(DESATIVADO);
    throw new Error(DESATIVADO);
  }
  // Uma chave de outro cadastro não pode herdar exclusões nem arquivos pendentes.
  if (sessao.funcionario_id !== cadastro.id) desconectar();
  const { access_token, refresh_token, expira_em } = login;
  const nova = { access_token, refresh_token, expira_em, funcionario_id: cadastro.id,
    nome: cadastro.nome, ultimo_envio: sessao.ultimo_envio || null,
    removidos: sessao.removidos, upload: sessao.upload };
  gravar(PAINEL, nova);
  sessao = nova;
  aviso = "";
  registrarMudancas(dados, modelos);
  notificar();
}

function limparMemoria() {
  clearTimeout(timer);
  sessao = {};
  itens = {};
  fila = {};
  enviado = {};
  aviso = "";
  tentativa = 0;
  ultimaMudanca = 0;
}

// Outra aba pode ter desconectado o aparelho enquanto o envio aguardava a rede.
function verificarSessao(s) {
  if (s.login) return s.signal?.throwIfAborted();
  if (s !== sessao || !s.access_token) throw new Error(REVOGADO);
  if (ler(PAINEL).refresh_token !== s.refresh_token) {
    limparMemoria();
    notificar();
    throw new Error(REVOGADO);
  }
}

export function desconectar() {
  limparMemoria();
  localStorage.removeItem(PAINEL);
  localStorage.removeItem(ENVIADO);
  localStorage.removeItem(FILA);
  notificar();
}

// Dois hashes de 32 bits. O conteúdo binário nunca entra na serialização.
function impressao(texto) {
  let a = 2166136261, b = 5381;
  for (let i = 0; i < texto.length; i++) {
    const c = texto.charCodeAt(i);
    a = Math.imul(a ^ c, 16777619);
    b = Math.imul(b, 33) ^ c;
  }
  return (a >>> 0).toString(36) + "." + (b >>> 0).toString(36);
}

export function registrarMudancas(dados, modelos) {
  if (!sessao.access_token) return;
  try {
    verificarSessao(sessao);
    const atuais = {};
    for (const [id, ponto] of Object.entries(dados.registros)) {
      const json = JSON.stringify(ponto);
      atuais["r:" + id] = { hash: impressao(json), json };
    }
    for (const [cliente, modelo] of Object.entries(modelos)) {
      const { base64, ...resto } = modelo;
      const json = JSON.stringify(resto);
      atuais["m:" + cliente] = { hash: impressao(json + ":" + base64.length), json, base64 };
    }
    // A fila só guarda datas. Conservar os metadados de exclusão até a confirmação,
    // inclusive se o app fechar sem internet. Nunca duplicar o arquivo no armazenamento.
    for (const k of new Set([...Object.keys(enviado), ...Object.keys(fila)])) {
      if (atuais[k]) continue;
      const json = itens[k]?.json || sessao.removidos?.[k] || "{}";
      atuais[k] = { hash: null, json };
    }

    let mudou = false;
    // Edições no mesmo milissegundo também precisam de horários distintos.
    const agora = Math.max(Date.now(), ultimaMudanca + 1);
    for (const [k, item] of Object.entries(atuais)) {
      if (fila[k]) {
        // Ao reabrir, preservar o horário original de uma alteração pendente.
        const pendente = itens[k] || (sessao.upload?.chave === k ? sessao.upload : null);
        if (!pendente || pendente.hash === item.hash) continue;
      } else if (item.hash === enviado[k]) continue;
      const anterior = Date.parse(fila[k] || sessao.ultimo_envio) || 0;
      const instante = Math.max(agora, anterior + 1);
      fila[k] = new Date(instante).toISOString();
      ultimaMudanca = Math.max(ultimaMudanca, instante);
      if (sessao.invalidos) delete sessao.invalidos[k];
      if (k.startsWith("m:")) {
        if (item.hash === null) (sessao.removidos ||= {})[k] = item.json;
        else if (sessao.removidos) delete sessao.removidos[k];
        if (sessao.upload?.chave === k) delete sessao.upload;
      }
      mudou = true;
    }
    itens = atuais;
    if (mudou) {
      gravar(FILA, fila);
      gravar(PAINEL, sessao);
      if (envio) mudouDuranteEnvio = true;
    }
    if (Object.keys(fila).length) enviarFila();
  } catch { if (sessao.access_token) aviso = SEM_ESPACO; }
}

async function enviarModelo(s, { chave, data, item }) {
  const { arquivo, perfil, ...config } = JSON.parse(item.json);
  const m = { cliente: chave.slice(2), nome_arquivo: arquivo, perfil: perfil || {}, config,
    excluido: item.hash === null, alterado_em: data };

  // Se o arquivo falhou, repetir diretamente o upload. Uma nova RPC poderia
  // devolver null para os metadados que o servidor já aceitou.
  let caminho;
  if (s.upload?.chave === chave && s.upload.data === data) caminho = s.upload.caminho;
  else {
    caminho = await autenticado(s, "/rest/v1/rpc/enviar_modelo", { m });
    if (s !== sessao || m.excluido || caminho === null || fila[chave] !== data) return;
    if (typeof caminho !== "string" || !caminho) throw new Error();
    s.upload = { chave, data, caminho, hash: item.hash };
    gravar(PAINEL, s);
  }
  const tipo = /\.xlsm$/i.test(arquivo) ? MIME_XLSM : MIME_XLSX;
  const rota = "/storage/v1/object/modelos/" + caminho.split("/").map(encodeURIComponent).join("/");
  await autenticado(s, rota, deBase64(item.base64), tipo);
}

async function enviarLote(s, lote) {
  try {
    if (lote[0].chave.startsWith("m:")) await enviarModelo(s, lote[0]);
    else {
      const registros = lote.map(({ chave, data, item }) => ({
        chave: chave.slice(2), dados: item.hash === null ? {} : JSON.parse(item.json),
        excluido: item.hash === null, alterado_em: data,
      }));
      const total = await autenticado(s, "/rest/v1/rpc/enviar_pontos", { registros });
      if (!Number.isInteger(total) || total < 0) throw new Error();
    }
  } catch (e) {
    if (s !== sessao || !s.access_token || e.status !== 400) throw e;
    // Só repetir dados recusados se forem editados.
    for (const { chave, data } of lote) {
      if (fila[chave] === data) (s.invalidos ||= {})[chave] = data;
    }
    gravar(PAINEL, s);
    return;
  }

  if (s !== sessao) return;
  for (const { chave, data, item } of lote) {
    if (fila[chave] !== data) continue;
    if (item.hash === null) {
      delete enviado[chave];
      delete itens[chave];
      if (s.removidos) delete s.removidos[chave];
    } else enviado[chave] = item.hash;
    if (s.upload?.chave === chave) delete s.upload;
    delete fila[chave];
  }
  s.ultimo_envio = new Date().toISOString();
  gravar(ENVIADO, enviado);
  gravar(FILA, fila);
  gravar(PAINEL, s);
  notificar();
}

async function processar(s) {
  try {
    do {
      mudouDuranteEnvio = false;
      const pontos = [], modelos = [];
      for (const [chave, data] of Object.entries(fila)) {
        if (!itens[chave] || s.invalidos?.[chave] === data) continue;
        const destino = chave.startsWith("r:") ? pontos : modelos;
        destino.push({ chave, data, item: itens[chave] });
      }
      for (let i = 0; i < pontos.length && s === sessao; i += 200) {
        await enviarLote(s, pontos.slice(i, i + 200));
      }
      for (const modelo of modelos) {
        if (s !== sessao) return;
        if (fila[modelo.chave] === modelo.data) await enviarLote(s, [modelo]);
      }
    } while (s === sessao && mudouDuranteEnvio);
  } catch (e) {
    if (s !== sessao || !s.access_token) return;
    aviso = e.name === "QuotaExceededError" ? SEM_ESPACO : SEM_REDE;
    if ((e.status == null || e.status >= 500) && tentativa < ESPERAS.length) {
      timer = setTimeout(iniciarEnvio, ESPERAS[tentativa++]);
    }
  }
}

function iniciarEnvio() {
  const s = sessao;
  aviso = "";
  envio = Promise.resolve().then(() => processar(s)).finally(() => {
    envio = null;
    notificar();
    if (s !== sessao && sessao.access_token) enviarFila();
  });
  notificar();
  return envio;
}

export function enviarFila() {
  if (envio) return envio;
  if (!sessao.access_token || !Object.keys(fila).length) return Promise.resolve();
  clearTimeout(timer);
  tentativa = 0;
  return iniciarEnvio();
}
