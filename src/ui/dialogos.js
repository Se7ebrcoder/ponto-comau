import { ErroAdaptador } from "../planilha/adaptador.js";
import { ErroGeracao } from "../planilha/geracao.js";
import { $, esc } from "./dom.js";

// ---------- Diálogos e avisos ----------
export function abrirDialogo(html) {
  const d = $("#dialogo");
  d.innerHTML = html;
  // Foca o título, e não o primeiro campo, para o iPhone não abrir teclado/calendário sozinho.
  // O autofocus vale já na abertura: sem ele, o showModal foca o primeiro campo antes de nós.
  const titulo = d.querySelector("h2");
  if (titulo) { titulo.tabIndex = -1; titulo.autofocus = true; }
  if (!d.open) d.showModal();
  if (titulo) titulo.focus({ preventScroll: true });
}
export function fecharDialogo() { $("#dialogo").close(); }

export function mostrarErro(titulo, mensagem) {
  abrirDialogo(`<div class="folha">
      <div class="icone-resultado falha"><svg viewBox="0 0 24 24"><path d="M12 8v5M12 16.5h.01"/></svg></div>
      <h2>${esc(titulo)}</h2>
      <p class="sub-folha" style="color:var(--texto)">${esc(mensagem)}</p>
      <button class="primario" data-acao="fechar">Entendi</button>
    </div>`);
}

// Aviso informativo (não é erro): mesmo formato, com ícone de informação.
export function mostrarInfo(titulo, mensagem) {
  abrirDialogo(`<div class="folha">
      <div class="icone-resultado info"><svg viewBox="0 0 24 24"><path d="M12 11v6M12 7.5h.01"/></svg></div>
      <h2>${esc(titulo)}</h2>
      <p class="sub-folha" style="color:var(--texto)">${esc(mensagem)}</p>
      <button class="primario" data-acao="fechar">Entendi</button>
    </div>`);
}

export const mensagemDe = (e) => (e instanceof ErroAdaptador || e instanceof ErroGeracao ? e.message : `Erro inesperado: ${e.message || e}`);

let avisoTimer;
export function avisar(texto) {
  const el = $("#aviso");
  el.textContent = texto;
  el.classList.add("visivel");
  clearTimeout(avisoTimer);
  avisoTimer = setTimeout(() => el.classList.remove("visivel"), 2000);
}
