// O arquivo leva apenas os dados locais da planilha, sem a sessão ou a fila do painel.
export function gerarBackup({ registros, config }, modelos) {
  return JSON.stringify({ app: "ponto-comau", versao: 1, exportadoEm: new Date().toISOString(), registros, config, modelos }, null, 2);
}

// Limites para o JSON local, antes de decodificar os modelos.
export const MAX_BACKUP = 16 * 1024 * 1024;
export class ErroBackup extends Error {}
function exigir(ok, campo) {
  if (!ok) throw new ErroBackup("Confira o backup. Campo inválido ou incompatível: " + campo + ".");
}
function objeto(v, campo) {
  exigir(v && typeof v === "object" && !Array.isArray(v), campo);
  return v;
}
function texto(v, max = 512) {
  exigir(typeof v === "string" && v.length <= max && !/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(v), "texto");
  return v;
}
function cliente(id) {
  exigir(/^[a-z0-9]+$/.test(texto(id, 64)) && !(id in Object.prototype), "cliente");
  return id;
}
function coluna(c) {
  exigir(/^[A-Z]{1,3}$/.test(texto(c, 3)), "coluna");
  return c;
}
function lista(itens, converter) {
  exigir(Array.isArray(itens) && itens.length <= 2000, "lista");
  return itens.map(converter);
}
function extra(x) {
  return { codigo: texto(x?.codigo), linha: texto(x.linha ?? "") };
}
function listas(v, modelo) {
  return Object.fromEntries(Object.entries(objeto(v, "listas")).map(([k, x]) => {
    if (!modelo) return [coluna(k), texto(x)];
    objeto(x, "opções");
    return [coluna(k), { padrao: x.padrao == null ? undefined : texto(x.padrao), extras: lista(x.extras ?? [], extra) }];
  }));
}
function ajustes(v) {
  const a = {};
  objeto(v, "ajustes");
  for (const k of ["pausa", "observacao"]) if (k in v) a[k] = v[k] === null ? null : coluna(v[k]);
  if ("pares" in v) a.pares = lista(v.pares, p => ({ entrada: coluna(p?.entrada), saida: coluna(p.saida) }));
  return a;
}

export function validarBackup(b, validarTurno, validarPeriodos) {
  exigir(b?.app === "ponto-comau" && (b.versao === undefined || b.versao === 1), "aplicativo ou versão");
  if (b.exportadoEm != null) exigir(Number.isFinite(Date.parse(texto(b.exportadoEm, 40))), "data do backup");
  const config = {}, c = objeto(b.config === undefined ? {} : b.config, "configuração");
  if (c.cliente != null) config.cliente = cliente(c.cliente);
  for (const k of ["jantarPadrao", "lembreteBackup"]) if (c[k] != null) {
    exigir(typeof c[k] === "boolean", k);
    config[k] = c[k];
  }
  for (const k of ["centroPadrao", "commessaPadrao"]) if (c[k] != null) config[k] = texto(c[k]);
  if (c.centrosExtras) config.centrosExtras = lista(c.centrosExtras, x => texto(x));
  if (c.commessasExtras) config.commessasExtras = lista(c.commessasExtras, extra);
  const registros = Object.values(objeto(b.registros, "registros"));
  exigir(registros.length <= 50000, "quantidade de registros");
  const pontos = registros.map(v => {
    objeto(v, "ponto");
    const data = texto(v.data, 10);
    exigir(/^\d{4}-\d\d-\d\d$/.test(data) && Number.isFinite(Date.parse(data)) &&
      new Date(data).toISOString().slice(0, 10) === data, "data do ponto");
    const r = { data, obs: texto(v.obs ?? "", 2048), listas: listas(v.listas ?? {}, false) };
    if (v.cliente !== undefined) r.cliente = cliente(v.cliente);
    for (const k of ["centro", "commessa"]) if (v[k] != null) r[k] = texto(v[k]);
    for (const k of ["inicio", "fim", "almocoSaida", "almocoVolta"]) {
      r[k] = texto(v[k] ?? "", 5);
      exigir(!r[k] || /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(r[k]), "horário");
    }
    exigir(v.jantar === undefined || typeof v.jantar === "boolean", "pausa");
    r.jantar = v.jantar ?? false;
    if (v.periodos !== undefined) {
      r.periodos = lista(v.periodos, p => {
        exigir(Array.isArray(p) && p.length === 2, "par de horários");
        return p.map(h => texto(h, 5));
      });
      exigir(!validarPeriodos(r.periodos), "períodos de " + data);
    } else exigir(!validarTurno(r), "turno de " + data);
    return r;
  });
  const antigos = b.modelo ? { [/ngc/i.test(b.modelo.arquivo) ? "ngc" : /gme/i.test(b.modelo.arquivo) ? "gme" : "comau"]: b.modelo } : {};
  const entradas = Object.entries(objeto(b.modelos === undefined ? antigos : b.modelos, "modelos"));
  exigir(entradas.length <= 100, "quantidade de modelos");
  const modelos = Object.fromEntries(entradas.map(([id, m]) => {
    cliente(id);
    objeto(m, "modelo");
    exigir(typeof m.base64 === "string" && m.base64.length > 0, "arquivo do modelo");
    exigir(m.zerarVazios === undefined || typeof m.zerarVazios === "boolean", "preenchimento");
    const novo = { base64: m.base64, ajustes: ajustes(m.ajustes ?? {}), zerarVazios: m.zerarVazios ?? (id === "ngc") };
    for (const k of ["nome", "arquivo", "importadoEm", "funcionario", "clienteFinal", "local"])
      if (m[k] != null) novo[k] = texto(m[k], 2048);
    if (m.listas != null) novo.listas = listas(m.listas, true);
    return [id, novo];
  }));
  return { pontos, config, modelos, data: b.exportadoEm ?? null };
}

// localStorage só é atômico por chave. Gravar os registros por último e
// desfazer as escritas anteriores se o navegador recusar alguma delas.
export function gravarRestauracao(storage, entradas) {
  const anteriores = entradas.map(([k]) => storage.getItem(k));
  let i = 0;
  try {
    for (; i < entradas.length; i++) storage.setItem(...entradas[i]);
  } catch {
    let falhou = false;
    // Reverter primeiro as gravações que aumentaram o uso de espaço.
    // Nunca apagar um modelo anterior para tentar recuperar a quota.
    const indices = Array.from({ length: i }, (_, j) => j);
    const saldo = j => entradas[j][1].length - (anteriores[j]?.length ?? 0);
    for (const j of indices.sort((a, b) => saldo(b) - saldo(a))) {
      try {
        if (anteriores[j] === null) storage.removeItem(entradas[j][0]);
        else storage.setItem(entradas[j][0], anteriores[j]);
      } catch { falhou = true; }
    }
    throw new ErroBackup(falhou ? "Não foi possível reverter todas as gravações. Preserve o backup e confira os dados antes de continuar." :
      "Gravação recusada. Os dados anteriores foram mantidos. Confira o espaço livre e as permissões.");
  }
}
