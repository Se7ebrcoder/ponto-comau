import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { gerarBackup } from "../src/dados/backup.js";

const chave = "abcd-efgh-jkmn-pqrs";
const senha = "ABCDEFGHJKMNPQRS";
const captcha = "verificacao-teste";
const ponto = { data: "2030-01-02", inicio: "08:00", fim: "15:00" };
const modelo = { arquivo: "teste.xlsm", base64: "AQID", perfil: { coluna: "A" }, ajustes: {}, nome: "Teste" };
const tokens = { access_token: "acesso-teste", refresh_token: "renovacao-teste", expires_in: 3600 };
const dados = () => ({ registros: { [ponto.data]: { ...ponto } }, config: {} });
const resposta = (valor, status = 200) => Response.json(valor, { status });
let modulo, memoria, chamadas, responder, instancia = 0;
const abrir = () => import("../src/nuvem/sincronizacao.js?teste=" + ++instancia);
const salvo = k => JSON.parse(memoria.get("ponto-comau." + k) ?? "null");
const requisicoes = nome => chamadas.filter(c => c.rota.endsWith(nome));
const proximoTurno = () => new Promise(resolve => setImmediate(resolve));

function padrao({ rota }) {
  if (rota.endsWith("grant_type=password")) return resposta(tokens);
  if (rota.endsWith("grant_type=refresh_token")) return resposta({ ...tokens, access_token: "novo-teste" });
  if (rota.endsWith("meu_cadastro")) return resposta([{ id: "p1", nome: "Teste" }]);
  if (rota.endsWith("enviar_pontos")) return resposta(0);
  if (rota.endsWith("enviar_modelo")) return resposta(null);
  throw new Error("Chamada inesperada " + rota);
}

beforeEach(async t => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.UTC(2030, 0, 2) });
  memoria = new Map();
  globalThis.localStorage = {
    getItem: k => memoria.get(k) ?? null,
    setItem: (k, valor) => memoria.set(k, String(valor)),
    removeItem: k => memoria.delete(k),
  };
  chamadas = [];
  responder = padrao;
  globalThis.fetch = async (url, { method, headers, body }) => {
    const rota = new URL(url).pathname + new URL(url).search;
    const corpo = typeof body === "string" ? JSON.parse(body) : new Uint8Array(body);
    const pedido = { rota, method, headers, corpo };
    chamadas.push(pedido);
    return responder(pedido);
  };
  modulo = await abrir();
  t.after(() => {
    for (const { method, headers, rota } of chamadas) {
      assert.equal(method, "POST");
      assert.match(headers.apikey, /^sb_publishable_/);
      if (rota.startsWith("/auth/")) assert.equal(headers.Authorization, undefined);
      else assert.match(headers.Authorization, /^Bearer (acesso|novo)-teste$/);
    }
  });
});

async function conectar(d = dados(), modelos = {}) {
  await modulo.conectar(chave, d, modelos, undefined, captcha);
  await modulo.enviarFila();
}

test("normaliza, valida antes da rede e deriva o e-mail por SHA-256 sem salvar a chave", async () => {
  assert.equal(modulo.normalizarChave("  abcd-efgh jkmn-pqrs "), senha);
  const hash = createHash("sha256").update("ponto-automisa:" + senha).digest("hex");
  const email = hash.slice(0, 32) + "@funcionario.invalid";
  assert.equal(await modulo.emailTecnico(chave), email);
  for (const valor of ["aaa", "I".repeat(16), "O".repeat(16), "0".repeat(16), "1".repeat(16), senha + "A"]) {
    await assert.rejects(modulo.conectar(valor, dados(), {}, undefined, captcha), /Confira a chave: são 16 letras e números\./);
  }
  modulo.registrarMudancas(dados(), {});
  assert.equal(chamadas.length, 0);
  assert.equal(memoria.size, 0);
  await conectar();
  assert.equal(chamadas[0].rota, "/auth/v1/token?grant_type=password");
  assert.deepEqual(chamadas[0].corpo, { email, password: senha, gotrue_meta_security: { captcha_token: captcha } });
  assert.deepEqual(chamadas[1].corpo, {});
  for (const v of memoria.values()) {
    assert.ok(!v.includes(senha) && !v.includes(chave) && !v.includes(email) && !v.includes(captcha));
  }
});

test("sem token de verificação, a conexão falha antes de acessar a rede", async () => {
  for (const valor of [undefined, null, "", "   "]) {
    await assert.rejects(modulo.conectar(chave, dados(), {}, undefined, valor), /verificação de segurança/);
  }
  assert.equal(chamadas.length, 0);
  assert.equal(memoria.size, 0);
});

test("captcha recusado pede nova verificação sem contar como erro de chave", async () => {
  for (const erro of [{ message: "CAPTCHA failed" }, { msg: "captcha expired" }, { error_code: "captcha_failed" }]) {
    responder = () => resposta(erro, 400);
    await assert.rejects(conectar(), /Refaça a verificação de segurança/);
  }
  assert.equal(memoria.size, 0);
  responder = padrao;
  await conectar();
  assert.equal(modulo.estadoPainel().conectado, true);
});

test("cinco erros consecutivos de login bloqueiam novas tentativas por 30 s", async t => {
  responder = () => resposta({}, 400);
  for (let i = 0; i < 5; i++) await assert.rejects(conectar(), /Chave não reconhecida/);
  t.mock.timers.tick(29999);
  modulo = await abrir();
  await assert.rejects(conectar(), /30 segundos/);
  assert.equal(chamadas.length, 5);
  t.mock.timers.tick(1);
  responder = padrao;
  await conectar();
  assert.equal(modulo.estadoPainel().conectado, true);
});

test("primeira conexão, confirmação com zero, edição isolada e exclusão após restauração", async () => {
  const d = dados(), outra = ponto.data + "#x";
  d.registros[outra] = { ...ponto, cliente: "x" };
  const modelos = { x: modelo };
  await modulo.conectar(chave, d, modelos, undefined, captcha);
  const ids = ["r:" + ponto.data, "r:" + outra, "m:x"];
  assert.deepEqual(Object.keys(salvo("fila")), ids);
  await modulo.enviarFila();
  assert.deepEqual(salvo("fila"), {});
  assert.deepEqual(Object.keys(salvo("enviado")), ids);
  assert.ok(modulo.estadoPainel().ultimo_envio);
  modulo.registrarMudancas(d, modelos);
  await modulo.enviarFila();
  assert.equal(chamadas.length, 4);

  d.registros[outra].fim = "17:00";
  modulo.registrarMudancas(d, modelos);
  assert.deepEqual(Object.keys(salvo("fila")), ["r:" + outra]);
  await modulo.enviarFila();
  const [editado] = chamadas.at(-1).corpo.registros;
  assert.equal(editado.chave, outra);
  assert.deepEqual(editado.dados, d.registros[outra]);
  assert.equal(editado.excluido, false);
  assert.match(editado.alterado_em, /Z$/);
  modulo.registrarMudancas(dados(), modelos);
  await modulo.enviarFila();
  const [apagado] = chamadas.at(-1).corpo.registros;
  assert.equal(apagado.chave, outra);
  assert.deepEqual(apagado.dados, {});
  assert.equal(apagado.excluido, true);
  assert.ok(!salvo("enviado")["r:" + outra]);
  modulo.registrarMudancas(dados(), modelos);
  assert.deepEqual(salvo("fila"), {});
});

test("lotes de até 200 e falha parcial mantêm apenas o que falta", async () => {
  const registros = {};
  for (let i = 0; i < 401; i++) {
    const data = new Date(Date.UTC(2030, 0, i + 1)).toISOString().slice(0, 10);
    registros[data] = { data };
  }
  responder = p => {
    if (p.rota.endsWith("enviar_pontos") && chamadas.length === 4) throw new TypeError();
    return padrao(p);
  };
  await conectar({ registros });
  assert.equal(Object.keys(salvo("fila")).length, 201);
  assert.equal(Object.keys(salvo("enviado")).length, 200);
  await modulo.enviarFila();
  assert.deepEqual(requisicoes("enviar_pontos").map(p => p.corpo.registros.length), [200, 200, 200, 1]);
  assert.equal(Object.keys(salvo("enviado")).length, 401);
  assert.deepEqual(salvo("fila"), {});
});

test("falhas 5xx aguardam 30 s, 2 min e 10 min, depois esperam novo gatilho", async t => {
  responder = p => p.rota.endsWith("enviar_pontos") ? resposta({}, 503) : padrao(p);
  await conectar();
  let n = 1;
  for (const ms of [30000, 120000, 600000]) {
    t.mock.timers.tick(ms - 1);
    await proximoTurno();
    assert.equal(requisicoes("enviar_pontos").length, n++);
    t.mock.timers.tick(1);
    await proximoTurno();
  }
  t.mock.timers.tick(900000);
  await proximoTurno();
  assert.equal(requisicoes("enviar_pontos").length, 4);
  responder = padrao;
  await modulo.enviarFila();
  assert.deepEqual(salvo("fila"), {});
});

test("erro de dado não entra em laço nem impede outros envios", async () => {
  const d = dados();
  responder = p => p.rota.endsWith("enviar_pontos") ? resposta({}, 400) : padrao(p);
  await conectar(d, { x: modelo });
  await modulo.enviarFila();
  assert.equal(requisicoes("enviar_pontos").length, 1);
  assert.ok(salvo("enviado")["m:x"]);
  assert.match(modulo.estadoPainel().mensagem, /recusou/);
  responder = padrao;
  d.registros[ponto.data].fim = "16:00";
  modulo.registrarMudancas(d, { x: modelo });
  await modulo.enviarFila();
  assert.deepEqual(salvo("fila"), {});
});

test("modelo com caminho envia bytes e tipo, null dispensa arquivo e remoção mantém metadados", async () => {
  responder = p => {
    if (p.rota.endsWith("enviar_modelo")) return resposta(p.corpo.m.cliente === "x" ? "a/b.xlsm" : null);
    if (p.rota.startsWith("/storage/")) return resposta({});
    return padrao(p);
  };
  const y = { arquivo: "teste.xlsx", base64: "BA==" };
  await conectar(dados(), { x: modelo, y });
  const [x, outro] = requisicoes("enviar_modelo").map(p => p.corpo.m);
  assert.deepEqual(x.config, { ajustes: {}, nome: "Teste" });
  assert.equal(x.nome_arquivo, modelo.arquivo);
  assert.deepEqual(x.perfil, modelo.perfil);
  assert.deepEqual(outro.perfil, {});
  const uploads = chamadas.filter(p => p.rota.startsWith("/storage/"));
  assert.equal(uploads.length, 1);
  assert.equal(uploads[0].rota, "/storage/v1/object/modelos/a/b.xlsm");
  assert.equal(uploads[0].headers["x-upsert"], "true");
  assert.equal(uploads[0].headers["Content-Type"], "application/vnd.ms-excel.sheet.macroEnabled.12");
  assert.deepEqual([...uploads[0].corpo], [1, 2, 3]);
  modulo.registrarMudancas(dados(), { y });
  await modulo.enviarFila();
  const removido = chamadas.at(-1).corpo.m;
  assert.deepEqual(removido, { ...x, excluido: true, alterado_em: removido.alterado_em });
  assert.deepEqual(salvo("fila"), {});
});

test("retoma arquivo pendente após reabrir sem repetir o cadastro do modelo", async () => {
  const modelos = { x: { ...modelo, arquivo: "teste.xlsx" } };
  responder = p => {
    if (p.rota.endsWith("enviar_modelo")) return resposta("a/b.xlsx");
    if (p.rota.startsWith("/storage/")) throw new TypeError();
    return padrao(p);
  };
  await conectar(dados(), modelos);
  assert.deepEqual(Object.keys(salvo("fila")), ["m:x"]);
  modulo = await abrir();
  responder = () => resposta({});
  modulo.registrarMudancas(dados(), modelos);
  await modulo.enviarFila();
  assert.equal(requisicoes("enviar_modelo").length, 1);
  assert.equal(requisicoes("b.xlsx").length, 2);
  assert.equal(chamadas.at(-1).headers["Content-Type"], "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  assert.deepEqual(salvo("fila"), {});
});

test("401 renova e repete uma vez com novo token, sem laço no segundo 401", async () => {
  let recusar = false;
  responder = p => p.rota.endsWith("enviar_pontos") && (recusar || p.headers.Authorization === "Bearer acesso-teste")
    ? resposta({}, 401) : padrao(p);
  await conectar();
  const pontos = requisicoes("enviar_pontos");
  assert.deepEqual(pontos.map(p => p.headers.Authorization), ["Bearer acesso-teste", "Bearer novo-teste"]);
  assert.deepEqual(pontos[0].corpo, pontos[1].corpo);
  assert.deepEqual(requisicoes("refresh_token")[0].corpo, { refresh_token: tokens.refresh_token });
  assert.deepEqual(salvo("fila"), {});
  recusar = true;
  modulo.registrarMudancas({ registros: {} }, {});
  await modulo.enviarFila();
  assert.equal(requisicoes("refresh_token").length, 2);
  assert.equal(requisicoes("enviar_pontos").length, 4);
  assert.equal(modulo.estadoPainel().pendentes, 1);
});

test("renova antes de enviar quando restam menos de 60 segundos", async t => {
  await conectar({ registros: {} });
  t.mock.timers.tick(3541000);
  modulo.registrarMudancas(dados(), {});
  await modulo.enviarFila();
  assert.equal(requisicoes("refresh_token").length, 1);
  assert.equal(requisicoes("enviar_pontos")[0].headers.Authorization, "Bearer novo-teste");
});

for (const status of [400, 401]) {
  test("renovação com " + status + " remove tokens, mantém fila e permite reconectar", async () => {
    responder = p => {
      if (p.rota.endsWith("enviar_pontos")) return resposta({}, 401);
      if (p.rota.endsWith("refresh_token")) return resposta({}, status);
      return padrao(p);
    };
    await conectar();
    assert.equal(salvo("painel").access_token, undefined);
    assert.equal(salvo("painel").refresh_token, undefined);
    assert.match(modulo.estadoPainel().mensagem, /foi desconectado/);
    assert.deepEqual(Object.keys(salvo("fila")), ["r:" + ponto.data]);
    await modulo.enviarFila();
    assert.equal(requisicoes("enviar_pontos").length, 1);
    responder = padrao;
    await conectar();
    assert.deepEqual(salvo("fila"), {});
  });
}

test("cadastro vazio ou 403 para os envios e informa o desligamento", async () => {
  responder = p => p.rota.endsWith("meu_cadastro") ? resposta([]) : padrao(p);
  await assert.rejects(conectar(), /desativado/);
  assert.equal(chamadas.length, 2);
  assert.equal(modulo.estadoPainel().conectado, false);
  responder = p => p.rota.endsWith("enviar_pontos") ? resposta({}, 403) : padrao(p);
  await conectar(dados(), { x: modelo });
  await modulo.enviarFila();
  assert.match(modulo.estadoPainel().mensagem, /desativado/);
  assert.equal(requisicoes("enviar_modelo").length, 0);
  assert.equal(requisicoes("enviar_pontos").length, 1);
});

test("duas chamadas simultâneas compartilham o envio e a confirmação não apaga uma nova edição", async () => {
  const d = dados();
  let liberar;
  const espera = new Promise(resolve => { liberar = resolve; });
  responder = p => p.rota.endsWith("enviar_pontos") ? espera : padrao(p);
  await modulo.conectar(chave, d, {}, undefined, captcha);
  const a = modulo.enviarFila(), b = modulo.enviarFila();
  assert.equal(a, b);
  assert.equal(requisicoes("enviar_pontos").length, 1);
  const antes = salvo("fila")["r:" + ponto.data];
  d.registros[ponto.data].fim = "19:00";
  modulo.registrarMudancas(d, {});
  const depois = salvo("fila")["r:" + ponto.data];
  assert.ok(depois > antes);
  modulo.registrarMudancas(d, {});
  assert.equal(salvo("fila")["r:" + ponto.data], depois);
  responder = padrao;
  liberar(resposta(1));
  await Promise.all([a, b]);
  assert.deepEqual(requisicoes("enviar_pontos").map(p => p.corpo.registros[0].dados.fim), ["15:00", "19:00"]);
  assert.deepEqual(salvo("fila"), {});
});

test("o backup real contém só dados locais e desconectar durante o envio não recria a sessão", async () => {
  const d = dados(), modelos = { x: modelo };
  memoria.set("ponto-comau.v1", JSON.stringify(d));
  memoria.set("ponto-comau.modelo-x", JSON.stringify(modelo));
  let liberar;
  const espera = new Promise(resolve => { liberar = resolve; });
  responder = p => p.rota.endsWith("enviar_pontos") ? espera : padrao(p);
  await modulo.conectar(chave, d, modelos, undefined, captcha);
  const envio = modulo.enviarFila();
  const texto = gerarBackup({ ...d, ...Object.fromEntries(memoria) }, modelos);
  const backup = JSON.parse(texto);
  assert.deepEqual(backup.registros, d.registros);
  assert.deepEqual(backup.modelos, modelos);
  for (const v of [captcha, tokens.access_token, tokens.refresh_token, "ponto-comau.painel", "ponto-comau.enviado", "ponto-comau.fila"]) {
    assert.ok(!texto.includes(v));
  }
  modulo.desconectar();
  liberar(resposta(1));
  await envio;
  assert.equal(requisicoes("enviar_modelo").length, 0);
  assert.deepEqual([...memoria.keys()], ["ponto-comau.v1", "ponto-comau.modelo-x"]);
  assert.deepEqual(salvo("v1"), d);
});

test("reabrir preserva a data e os metadados de uma exclusão de modelo feita sem rede", async () => {
  await conectar(dados(), { x: modelo });
  responder = () => { throw new TypeError(); };
  modulo.registrarMudancas(dados(), {});
  await modulo.enviarFila();
  const data = salvo("fila")["m:x"];
  assert.ok(data);
  assert.ok(!memoria.get("ponto-comau.painel").includes(modelo.base64));
  modulo = await abrir();
  responder = padrao;
  modulo.registrarMudancas(dados(), {});
  await modulo.enviarFila();
  assert.deepEqual(chamadas.at(-1).corpo.m, {
    cliente: "x", nome_arquivo: modelo.arquivo, config: { nome: "Teste", ajustes: {} },
    perfil: modelo.perfil, excluido: true, alterado_em: data,
  });
  assert.deepEqual(salvo("fila"), {});
  assert.ok(!memoria.get("ponto-comau.painel").includes(modelo.arquivo));
});

test("desconexão em outra aba durante o envio impede regravar tokens ou continuar a fila", async () => {
  let liberar;
  const espera = new Promise(resolve => { liberar = resolve; });
  responder = p => p.rota.endsWith("enviar_pontos") ? espera : padrao(p);
  await modulo.conectar(chave, dados(), { x: modelo }, undefined, captcha);
  const envio = modulo.enviarFila();
  const outraAba = await abrir();
  outraAba.desconectar();
  liberar(resposta(1));
  await envio;
  assert.equal(modulo.estadoPainel().conectado, false);
  assert.equal(requisicoes("enviar_modelo").length, 0);
  assert.equal(memoria.size, 0);
});

test("falha de armazenamento ao registrar mudanças não interrompe o uso local", async () => {
  await conectar();
  const d = dados();
  d.registros[ponto.data].fim = "20:00";
  localStorage.setItem = () => { throw new DOMException("", "QuotaExceededError"); };
  assert.doesNotThrow(() => modulo.registrarMudancas(d, {}));
  assert.match(modulo.estadoPainel().mensagem, /espaço/);
  assert.equal(d.registros[ponto.data].fim, "20:00");
});
