import { MESES } from "../nucleo/datas.js";

export const $ = (sel, raiz = document) => raiz.querySelector(sel);
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// Máscara do campo de hora digitado: "1515" vira "15:15".
export function mascaraHora(el) {
  const d = el.value.replace(/\D/g, "").slice(0, 4);
  el.value = d.length > 2 ? `${d.slice(0, 2)}:${d.slice(2)}` : d;
}
// Ao sair do campo completa formas curtas: "9" → 09:00, "15" → 15:00, "930" → 09:30.
export function completarHora(el) {
  const d = el.value.replace(/\D/g, "");
  if (!d) return;
  const n = d.length <= 2 ? d.padStart(2, "0") + "00" : d.padStart(4, "0");
  el.value = `${n.slice(0, 2)}:${n.slice(2, 4)}`;
}

// Campo de hora digitado no teclado numérico do celular (em vez do seletor de rolagem).
// O exemplo "–:–" (um traço de cada lado, sem ligadura da fonte) e o cursor do campo vazio são desenhados pelo app, com os dois pontos no centro exato.
export const campoHora = (id, valor, rotulo) => `<span class="hora-caixa"><input type="text" id="${id}" class="hora" value="${esc(valor)}"
  inputmode="numeric" pattern="[0-9]*" maxlength="5" placeholder=" " autocomplete="off" enterkeyhint="next" aria-label="${esc(rotulo)}"><span class="hora-exemplo" aria-hidden="true"><span>–</span><span class="dp">:<i class="cursor-falso"></i></span><span>–</span></span></span>`;

export function navegacaoMes(ui) {
  const seta = (d) => `<svg viewBox="0 0 24 24"><path d="${d}"/></svg>`;
  return `<div class="nav-mes">
      <button class="icone-btn" data-acao="mes-anterior" aria-label="Mês anterior">${seta("M15 18l-6-6 6-6")}</button>
      <span>${MESES[ui.mes - 1]} de ${ui.ano}</span>
      <button class="icone-btn" data-acao="mes-seguinte" aria-label="Próximo mês">${seta("M9 18l6-6-6-6")}</button>
    </div>`;
}

// Abre o "Compartilhar" do iPhone com os arquivos (Salvar em Arquivos, WhatsApp, e-mail...).
// Sem suporte a compartilhar (ex.: computador), baixa os arquivos.
export async function entregarArquivos(arquivos) {
  if (navigator.canShare?.({ files: arquivos })) {
    try { await navigator.share({ files: arquivos }); return true; }
    catch (e) { if (e.name === "AbortError") return false; }
  }
  await baixarArquivos(arquivos);
  return true;
}

export async function baixarArquivos(arquivos) {
  for (const arquivo of arquivos) {
    const url = URL.createObjectURL(arquivo);
    const a = Object.assign(document.createElement("a"), { href: url, download: arquivo.name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    await new Promise((r) => setTimeout(r, 400));
  }
}

export function escolherArquivo(aceita) {
  return new Promise((resolve) => {
    const input = $("#arquivo");
    input.value = "";
    input.accept = aceita;
    input.onchange = () => resolve(input.files[0] || null);
    input.click();
  });
}
