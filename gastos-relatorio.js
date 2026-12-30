import { dataBR, semAcento } from "./src/nucleo/datas.js";
import { lerNota, plural, reais, total } from "./src/dados/gastos.js";

// PDF A4 com texto em WinAnsi e as fotos JPEG embutidas sem nova compressão.
const W = '278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584'.split(',').map(Number);
const WIN = { '–': 150, '—': 151, '‘': 145, '’': 146, '“': 147, '”': 148, '•': 149, '…': 133, '€': 128, '\u00a0': 32, '\u202f': 32 };
function largura(texto, tamanho) {
  const simples = texto.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[\u00a0\u202f]/g, " ");
  return [...simples].reduce((s, c) => s + (W[c.charCodeAt(0) - 32] || 556), 0) * tamanho / 1000;
}

function latin(texto) {
  return [...texto.normalize("NFC")].map(c => {
    const n = WIN[c] ?? c.codePointAt(0);
    return n < 32 || n > 255 ? "?" : String.fromCharCode(n);
  }).join("").replace(/[\\()]/g, "\\$&");
}

function linhas(texto, tamanho, limite) {
  const partes = [];
  let linha = "";
  for (const palavra of texto.split(/\s+/)) {
    if (linha && largura(linha + " " + palavra, tamanho) > limite) {
      partes.push(linha);
      linha = "";
    }
    if (linha) linha += " ";
    for (const c of palavra) {
      if (largura(linha + c, tamanho) > limite) {
        partes.push(linha);
        linha = "";
      }
      linha += c;
    }
  }
  if (linha) partes.push(linha);
  return partes;
}

async function gerarPdf(itens, titulo, nome) {
  const paginas = [], fotos = [];
  const cinza = "0.33 0.38 0.45", azul = "0.1 0.31 0.64";
  const soma = reais(total(itens));
  let p;
  function pagina() {
    p = { comandos: [] };
    paginas.push(p);
  }
  function texto(s, x, y, tamanho = 10, { negrito, direita, cor = "0.06 0.09 0.15" } = {}) {
    if (direita) x -= largura(s, tamanho);
    const fonte = negrito ? "B" : "R";
    p.comandos.push(`BT /${fonte} ${tamanho} Tf ${cor} rg ${x.toFixed(2)} ${y} Td (${latin(s)}) Tj ET`);
  }
  function linha(y, cor = "0.82 0.85 0.9") {
    p.comandos.push(`${cor} RG 0.6 w 40 ${y} m 555 ${y} l S`);
  }
  function colunas(y) {
    texto("Data", 40, y, 9, { cor: cinza });
    texto("Item", 110, y, 9, { cor: cinza });
    texto("Comprovante", 350, y, 9, { cor: cinza });
    texto("Valor", 555, y, 9, { cor: cinza, direita: true });
    linha(y - 8, cinza);
    return y - 26;
  }
  pagina();
  texto(titulo, 40, 780, 22, { negrito: true });
  texto(`Gerado em ${new Date().toLocaleDateString("pt-BR")}`, 40, 760, 10.5, { cor: cinza });
  if (nome) texto(nome, 40, 740, Math.min(10.5, 515 / largura(nome, 1)));
  texto("Total", 40, 716, 10, { cor: cinza });
  texto(soma, 40, 688, 26, { negrito: true, cor: azul });
  const sem = itens.filter(g => !g.files.length).length;
  texto(plural(itens.length, "item", "itens") + (sem ? ` · ${sem} sem comprovante` : " · todos com comprovante"),
    40, 668, 10, { cor: cinza });

  let y = colunas(632);
  for (const g of itens) {
    const descricao = linhas(g.desc, 10.5, 225), obs = linhas(g.note, 9, 225);
    if (y - descricao.length * 14 - obs.length * 12 < 72) {
      pagina();
      y = colunas(790);
    }
    texto(dataBR(g.date), 40, y, 10.5);
    texto(reais(g.value), 555, y, 10.5, { direita: true, negrito: true });
    const n = g.files.filter(f => f.w).length, anexos = g.files.length - n;
    const notas = [n && plural(n, "foto", "fotos"), anexos && plural(anexos, "PDF", "PDFs")].filter(Boolean);
    texto(notas.join(" + ") || "Sem comprovante", 350, y, 10, notas.length ? {} : { cor: "0.72 0.3 0.02" });
    for (const s of descricao) { texto(s, 110, y, 10.5); y -= 14; }
    for (const s of obs) { texto(s, 110, y, 9, { cor: cinza }); y -= 12; }
    linha(y - 2);
    y -= 18;
  }
  if (y < 70) { pagina(); y = 780; }
  texto("Total", 40, y - 8, 12, { negrito: true });
  texto(soma, 555, y - 8, 12, { negrito: true, direita: true });

  for (const g of itens) {
    const imagens = g.files.filter(f => f.w);
    for (const [i, f] of imagens.entries()) {
      pagina();
      texto(linhas(g.desc, 14, 360)[0], 40, 796, 14, { negrito: true });
      texto(reais(g.value), 555, 796, 14, { negrito: true, direita: true });
      const indice = imagens.length > 1 ? ` ${i + 1} de ${imagens.length}` : "";
      texto(`Comprovante${indice} · ${dataBR(g.date)}`, 40, 779, 10, { cor: cinza });
      const escala = Math.min(515 / f.w, 715 / f.h, 1);
      const w = f.w * escala, h = f.h * escala;
      p.foto = fotos.length;
      fotos.push({ blob: await lerNota(f.id), w: f.w, h: f.h });
      p.comandos.push(`q ${w.toFixed(2)} 0 0 ${h.toFixed(2)} ${((595 - w) / 2).toFixed(2)} ${(762 - h).toFixed(2)} cm /Foto Do Q`);
    }
  }
  for (const [i, atual] of paginas.entries()) {
    p = atual;
    texto(`${i + 1} de ${paginas.length}`, 555, 24, 8.5, { cor: cinza, direita: true });
  }
  return montarPdf(paginas, fotos);
}

function montarPdf(paginas, fotos) {
  const partes = [], posicoes = [];
  let tamanho = 0;
  function adicionar(dado) {
    const parte = typeof dado === "string" ? Uint8Array.from(dado, c => c.charCodeAt(0)) : dado;
    partes.push(parte);
    tamanho += parte.size ?? parte.length;
  }
  function objeto(id, ...dados) {
    posicoes[id] = tamanho;
    adicionar(`${id} 0 obj\n`);
    dados.forEach(adicionar);
    adicionar("\nendobj\n");
  }

  // Objetos 1 a 4 são o catálogo, o índice de páginas e as fontes.
  // Cada página ocupa dois objetos (página e conteúdo). As fotos vêm no fim.
  const inicioFotos = 5 + paginas.length * 2;
  adicionar("%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n");
  objeto(1, "<</Type/Catalog/Pages 2 0 R>>");
  const ids = paginas.map((_, i) => `${5 + i * 2} 0 R`).join(" ");
  objeto(2, `<</Type/Pages/Count ${paginas.length}/Kids[${ids}]>>`);
  for (const [i, fonte] of ["Helvetica", "Helvetica-Bold"].entries())
    objeto(3 + i, `<</Type/Font/Subtype/Type1/BaseFont/${fonte}/Encoding/WinAnsiEncoding>>`);
  for (const [i, p] of paginas.entries()) {
    const id = 5 + i * 2, conteudo = p.comandos.join("\n");
    const imagem = p.foto == null ? "" : `/XObject<</Foto ${inicioFotos + p.foto} 0 R>>`;
    objeto(id, `<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents ${id + 1} 0 R` +
      `/Resources<</Font<</R 3 0 R/B 4 0 R>>${imagem}>>>>`);
    objeto(id + 1, `<</Length ${conteudo.length}>>stream\n`, conteudo, "\nendstream");
  }
  for (const [i, { w, h, blob }] of fotos.entries()) {
    objeto(inicioFotos + i, `<</Type/XObject/Subtype/Image/Width ${w}/Height ${h}/ColorSpace/DeviceRGB` +
      `/BitsPerComponent 8/Filter/DCTDecode/Length ${blob.size}>>stream\n`, blob, "\nendstream");
  }
  const n = posicoes.length, indice = tamanho;
  adicionar(`xref\n0 ${n}\n0000000000 65535 f \n`);
  for (const pos of posicoes.slice(1)) adicionar(String(pos).padStart(10, "0") + " 00000 n \n");
  adicionar(`trailer\n<</Size ${n}/Root 1 0 R>>\nstartxref\n${indice}\n%%EOF`);
  return new Blob(partes, { type: "application/pdf" });
}


export async function relatorio(lista, mes, titulo, nome) {
  const base = "gastos-" + mes;
  const pdf = await gerarPdf(lista, titulo, nome);
  if (!lista.some(g => g.files.some(f => !f.w)))
    return new File([pdf], base + ".pdf", { type: pdf.type });

  const zip = new window.JSZip();
  zip.file(base + ".pdf", pdf);
  for (const [i, g] of lista.entries()) {
    const item = semAcento(g.desc).toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40);
    for (const [k, f] of g.files.entries()) {
      if (!f.w) zip.file(`comprovantes/${i + 1}-${item}-${k + 1}.pdf`, await lerNota(f.id));
    }
  }
  return new File([await zip.generateAsync({ type: "blob" })], base + ".zip", { type: "application/zip" });
}
