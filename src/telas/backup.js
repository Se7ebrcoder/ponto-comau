import { normalizarRegistros, PADRAO, NOMES_ANTIGOS, migrarListas, chaveModelo, CHAVE } from "../dados/armazenamento.js";
import { gerarBackup, MAX_BACKUP, ErroBackup, validarBackup, mesclarGastos, gravarRestauracao } from "../dados/backup.js";
import { lerGastos, gastosVisiveis, CHAVE_GASTOS } from "../dados/gastos.js";
import { dados, modelos, salvar, render, ui, validarPeriodos, restaurarDados } from "../estado.js";
import { deBase64 } from "../nucleo/arquivos.js";
import { validarTurno } from "../nucleo/horas.js";
import { analisar, lerPlanilha } from "../planilha/adaptador.js";
import { aplicarAjustes } from "../planilha/listas.js";
import { fecharDialogo, mostrarErro, avisar, abrirDialogo } from "../ui/dialogos.js";
import { baixarArquivos, entregarArquivos, $, escolherArquivo } from "../ui/dom.js";

// ---------- Backup ----------
const ARQUIVO_BACKUP = "backup-pontos.json";
const PASTA_BACKUP = "Backup Pontos";
const INTERVALO_BACKUP = 24 * 60 * 60 * 1000;
const ADIAMENTO_BACKUP = 6 * 60 * 60 * 1000; // "Depois": o lembrete volta em 6 horas
// No Android, o navegador pode gravar direto numa pasta; se não puder, o arquivo vai para Downloads.
export const ehAndroid = /Android/i.test(navigator.userAgent);
export const temPastaNoAparelho = ehAndroid && !!window.showDirectoryPicker;

export async function fazerBackup({ trocarPasta = false } = {}) {
  fecharDialogo();
  // O arquivo de backup vai para onde você escolher.
  // Nome fixo: na mesma pasta, o arquivo novo substitui o anterior.
  let conteudo;
  try { conteudo = gerarBackup(dados, modelos, lerGastos()); }
  catch { return mostrarErro("Backup interrompido", "Não foi possível ler os dados locais dos gastos."); }
  const arquivo = new File([conteudo], ARQUIVO_BACKUP, { type: "application/json" });
  let ok = true;
  let falhaNaPasta = false;
  if (trocarPasta || usaPasta()) {
    try { ok = await gravarNaPasta(arquivo, trocarPasta); }
    catch (e) {
      if (e.name === "AbortError") return;
      // Sem gravar na pasta, o backup não se perde: baixa o arquivo e deixa de insistir nessa pasta.
      falhaNaPasta = true;
      dados.config.pastaFalhou = true;
      dados.config.pastaBackup = null;
      await guardarPasta(null);
      await baixarArquivos([arquivo]);
    }
  } else if (ehAndroid) {
    await baixarArquivos([arquivo]);
  } else {
    ok = await entregarArquivos([arquivo]);
  }
  if (!ok) return;
  dados.config.ultimoBackup = new Date().toISOString();
  salvar({ alterou: false });
  render();
  if (falhaNaPasta) mostrarErro("Backup salvo em Downloads", "Não foi possível gravar na pasta escolhida. Para tentar outra pasta, vá em Ajustes, Pasta do backup.");
  else avisar("Backup criado");
}

// ---------- Pasta do backup (Android) ----------
export const usaPasta = () => temPastaNoAparelho && !dados.config.pastaFalhou;
const lugarDoBackup = () => (ehAndroid && !usaPasta() ? "em Downloads" : `na pasta ${PASTA_BACKUP}`);

export function descricaoPasta() {
  const nome = dados.config.pastaBackup;
  if (!nome) return dados.config.pastaFalhou ? "Downloads" : "Nenhuma escolhida";
  return nome === PASTA_BACKUP ? PASTA_BACKUP : `${PASTA_BACKUP}, dentro de ${nome}`;
}

export function dicaBackup() {
  if (usaPasta()) return `O arquivo novo substitui o anterior na pasta ${PASTA_BACKUP}.`;
  if (ehAndroid) return "O arquivo vai para Downloads. O aparelho pode criar cópias numeradas: ao restaurar, use a mais recente.";
  return `O arquivo tem sempre o mesmo nome. Salve na pasta ${PASTA_BACKUP} e confirme a substituição do anterior.`;
}

// O acesso à pasta fica guardado no próprio navegador, e não vai no arquivo de backup.
function abrirBancoPasta() {
  return new Promise((ok, erro) => {
    const pedido = indexedDB.open("ponto-comau.backup", 1);
    pedido.onupgradeneeded = () => pedido.result.createObjectStore("pasta");
    pedido.onsuccess = () => ok(pedido.result);
    pedido.onerror = () => erro(pedido.error);
  });
}
async function lerPastaGuardada() {
  try {
    const banco = await abrirBancoPasta();
    return await new Promise((ok, erro) => {
      const pedido = banco.transaction("pasta").objectStore("pasta").get("backup");
      pedido.onsuccess = () => ok(pedido.result || null);
      pedido.onerror = () => erro(pedido.error);
    });
  } catch { return null; }
}
async function guardarPasta(pasta) {
  try {
    const banco = await abrirBancoPasta();
    await new Promise((ok, erro) => {
      const tx = banco.transaction("pasta", "readwrite");
      if (pasta) tx.objectStore("pasta").put(pasta, "backup"); else tx.objectStore("pasta").delete("backup");
      tx.oncomplete = ok;
      tx.onerror = () => erro(tx.error);
    });
  } catch { /* sem guardar, o app pergunta a pasta de novo no próximo backup */ }
}

// Retorna false se o usuário negar o acesso. Erros seguem para quem chamou.
async function gravarNaPasta(arquivo, trocarPasta) {
  const modo = { mode: "readwrite" };
  let pasta = trocarPasta ? null : await lerPastaGuardada();
  if (pasta) {
    if ((await pasta.queryPermission(modo)) !== "granted" && (await pasta.requestPermission(modo)) !== "granted") return false;
  } else {
    pasta = await window.showDirectoryPicker(modo);
  }
  const destino = pasta.name === PASTA_BACKUP ? pasta : await pasta.getDirectoryHandle(PASTA_BACKUP, { create: true });
  const item = await destino.getFileHandle(ARQUIVO_BACKUP, { create: true });
  const escrita = await item.createWritable();
  await escrita.write(arquivo);
  await escrita.close();
  // Confere o que foi gravado, porque este arquivo substitui o único backup anterior.
  if ((await item.getFile()).size !== arquivo.size) throw new Error("Arquivo gravado incompleto");
  await guardarPasta(pasta);
  dados.config.pastaBackup = pasta.name;
  dados.config.pastaFalhou = false;
  return true;
}

// ---------- Lembrete de backup ----------
// O navegador não grava sozinho nos arquivos do aparelho: o app avisa e o usuário confirma com um toque.
let backupAdiadoAte = 0;

function estadoBackup() {
  const c = dados.config;
  if (ui.aba === "gasto") return null;
  if (!Object.keys(dados.registros).length && !gastosVisiveis().length) return null;
  if (c.lembreteBackup === null) return "convite";
  if (!c.lembreteBackup || Date.now() < backupAdiadoAte) return null;
  const ultimo = Date.parse(c.ultimoBackup) || 0;
  if (!ultimo) return "pendente";
  return Date.now() - ultimo >= INTERVALO_BACKUP && (Date.parse(c.alteradoEm) || 0) > ultimo ? "pendente" : null;
}

export function atualizarFaixaBackup() {
  const faixa = $("#faixa-backup");
  const estado = estadoBackup();
  faixa.hidden = !estado;
  if (!estado) { faixa.innerHTML = ""; return; }
  const ultimo = dados.config.ultimoBackup;
  const [titulo, texto, recusar, aceitar] = estado === "convite"
    ? ["Ativar backup automático?", `A cada 24h o app lembra de salvar os dados ${lugarDoBackup()}. As notas ficam fora do backup.`, ["backup-recusar", "Agora não"], ["backup-ativar", "Ativar"]]
    : ["Há alterações sem backup", ultimo ? `Último backup em ${new Date(ultimo).toLocaleDateString("pt-BR")}.` : "Nenhum backup feito ainda.", ["backup-adiar", "Depois"], ["backup-lembrete", "Fazer backup"]];
  faixa.innerHTML = `<div class="pilha-v">
      <span class="lbl-forte">${titulo}</span>
      <span class="dica">${texto}</span>
    </div>
    <div class="faixa-botoes">
      <button class="link mudo" data-acao="${recusar[0]}">${recusar[1]}</button>
      <button class="link" data-acao="${aceitar[0]}">${aceitar[1]}</button>
    </div>`;
}

// O primeiro backup explica como criar a pasta, e oferece restaurar antes de substituir um backup antigo.
export function guiaBackup() {
  const passos = usaPasta()
    ? `<li>Toque em <b>Fazer o backup</b> e crie ou escolha uma pasta do aparelho.</li>
        <li>Permita o acesso à pasta. Se ela não se chamar <b>${PASTA_BACKUP}</b>, o app cria essa pasta dentro dela.</li>
        <li>Nas próximas vezes, um toque substitui o arquivo.</li>`
    : ehAndroid
      ? `<li>Toque em <b>Fazer o backup</b>. O arquivo vai para <b>Downloads</b>.</li>
        <li>O aparelho pode criar cópias numeradas. Ao restaurar, use a mais recente.</li>`
      : `<li>Toque em <b>Fazer o backup</b> e depois em <b>Salvar em Arquivos</b>.</li>
        <li>Escolha <b>No Meu iPhone</b> e crie a pasta <b>${PASTA_BACKUP}</b>.</li>
        <li>Toque em <b>Salvar</b>. Nas próximas vezes, use a mesma pasta e confirme a substituição.</li>`;
  const aviso = usaPasta() || !ehAndroid ? "Cada backup substitui o anterior. Aparelho novo ou sem dados? Restaure antes." : "Aparelho novo ou sem dados? Restaure antes de fazer um novo backup.";
  abrirDialogo(`<div class="folha">
      <h2>Primeiro backup</h2>
      <p class="sub-folha">O backup inclui os gastos. Para guardar também as fotos e os PDFs das notas, exporte o mês em Gastos.</p>
      <ol class="passos">${passos}</ol>
      <p class="sub-folha">${aviso}</p>
      <div class="pilha">
        <button class="primario" data-acao="backup-guia">Fazer o backup</button>
        <button class="secundario" data-acao="restaurar">Restaurar um backup</button>
        <button class="link mudo" style="width:100%;min-height:44px" data-acao="fechar">Agora não</button>
      </div>
    </div>`);
}

export const precisaGuia = () => !dados.config.ultimoBackup || (usaPasta() && !dados.config.pastaBackup);

export function definirLembreteBackup(ativo) {
  dados.config.lembreteBackup = ativo;
  salvar({ alterou: false });
  render();
  if (ativo && precisaGuia()) guiaBackup();
}

export async function restaurarBackup(enviarGastos) {
  let novos, proximo, qtd, adicionados = 0;
  try {
    const arq = await escolherArquivo(".json,application/json");
    if (!arq) return;
    if (arq.size > MAX_BACKUP) throw new ErroBackup("O backup excede o limite de 16 MB.");
    const backup = validarBackup(JSON.parse(await arq.text()), validarTurno, validarPeriodos);
    const registros = normalizarRegistros(backup.pontos);
    qtd = backup.pontos.length;
    if (Object.keys(registros).length !== qtd) throw new ErroBackup("Há pontos repetidos para a mesma data e cliente.");
    const config = { ...PADRAO.config, ...backup.config, ultimoBackup: backup.data, alteradoEm: backup.data };
    proximo = { registros, config };
    novos = backup.modelos;
    const quando = backup.data ? " de " + new Date(backup.data).toLocaleDateString("pt-BR") : "";
    if (!confirm(`Restaurar ${qtd} registros, ${backup.gastos.length} gastos e ${Object.keys(novos).length} modelos do backup${quando}? Os pontos e ajustes atuais serão substituídos. Gastos existentes e modelos de outros clientes serão mantidos. As notas não estão no backup.`)) return;
    for (const [id, m] of Object.entries(novos)) {
      // O perfil do JSON não é confiável, mesmo quando a versão coincide.
      try {
        let perfil = analisar(await lerPlanilha(window.JSZip, deBase64(m.base64)));
        if (m.ajustes.pares && m.ajustes.pares.length !== perfil.pares.length) throw new Error();
        const permitidas = new Set([...Object.keys(perfil.cabecalhos), ...perfil.pares.flatMap(p => [p.entrada, p.saida]), perfil.pausa, perfil.observacao]);
        perfil = aplicarAjustes(perfil, m.ajustes);
        m.perfil = perfil;
        const cols = perfil.pares.flatMap(p => [p.entrada, p.saida]).concat(perfil.pausa, perfil.observacao).filter(Boolean);
        if (cols.some(c => !permitidas.has(c)) || new Set(cols).size !== cols.length) throw new Error();
        m.nome ||= NOMES_ANTIGOS[id] || id.toUpperCase();
        m.arquivo ||= m.nome + ".xlsx";
        m.listas ||= migrarListas(id, perfil, config);
      } catch {
        throw new ErroBackup(`Não foi possível conferir o modelo de ${id}. Nenhum dado foi alterado.`);
      }
    }
    const entradas = Object.entries(novos).map(([id, m]) => [chaveModelo(id), JSON.stringify(m)]);
    if (backup.gastos.length) {
      const atuais = lerGastos(), todos = mesclarGastos(atuais, backup.gastos);
      adicionados = todos.length - atuais.length;
      if (adicionados) entradas.push([CHAVE_GASTOS, JSON.stringify(todos)]);
    }
    entradas.push([CHAVE, JSON.stringify(proximo)]);
    gravarRestauracao(localStorage, entradas);
  } catch (e) {
    return mostrarErro("Restauração interrompida", e instanceof ErroBackup ? e.message :
      e instanceof SyntaxError ? "O arquivo não contém JSON válido." : "Confira o arquivo e a permissão de armazenamento do aparelho.");
  }
  restaurarDados(proximo, novos);
  render();
  avisar(`${qtd} registros restaurados · ${adicionados} gastos adicionados`);
  enviarGastos();
}

export function adiarBackup() {
  backupAdiadoAte = Date.now() + ADIAMENTO_BACKUP;
  atualizarFaixaBackup();
}
