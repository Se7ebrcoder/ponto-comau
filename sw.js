// Guarda os arquivos do app no aparelho para funcionar sem internet.
// Ao publicar uma nova versão, aumente VERSAO para os aparelhos baixarem os arquivos novos.
const VERSAO = "ponto-v46";
const PREFIXO = "automisa:" + self.registration.scope + ":";
const CACHE = PREFIXO + VERSAO;
const ARQUIVOS = [
  "./", "index.html", "manifest.webmanifest", "estilos/base.css", "estilos/gastos.css",
  "src/main.js", "src/estado.js",
  "src/nucleo/arquivos.js", "src/nucleo/datas.js", "src/nucleo/horas.js", "src/nucleo/registros.js",
  "src/planilha/adaptador.js", "src/planilha/formulas.js", "src/planilha/geracao.js",
  "src/planilha/listas.js", "src/planilha/exportacao.js", "src/planilha/comprovante.js",
  "src/dados/armazenamento.js", "src/dados/backup.js", "src/dados/gastos.js",
  "src/nuvem/sincronizacao.js", "src/nuvem/gastos.js", "src/relatorios/gastos-pdf.js",
  "src/ui/dom.js", "src/ui/dialogos.js", "src/ui/tema.js", "src/ui/turnstile.js",
  "src/telas/inicio.js", "src/telas/registrar.js", "src/telas/registros.js", "src/telas/gastos.js",
  "src/telas/modelo.js", "src/telas/gerar.js", "src/telas/ajustes.js", "src/telas/painel.js", "src/telas/backup.js",
  "vendor/jszip.min.js", "fonts/manrope-latin-wght-normal.woff2",
  "icons/icon-180.png", "icons/icon-192.png", "icons/icon-512.png", "icons/icon-maskable-512.png", "icons/logo.jpg",
  "relogio-robo/relogio-robo.css", "relogio-robo/relogio-robo.js", "relogio-robo/robo/base.jpg", "relogio-robo/robo/traseira.webp",
  "relogio-robo/robo/motor.webp", "relogio-robo/robo/antebraco.webp", "relogio-robo/robo/frente.webp", "relogio-robo/robo/garra.webp",
  "relogio-robo/robo/dedo1.webp", "relogio-robo/robo/dedo2.webp",
];

self.addEventListener("install", (e) => {
  // "reload": busca no servidor, sem reaproveitar arquivo antigo guardado pelo navegador.
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ARQUIVOS.map((u) => new Request(u, { cache: "reload" })))).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys()
    .then((chaves) => Promise.all(chaves.filter((k) => k.startsWith(PREFIXO) && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// O app pergunta a versão (mostrada em Ajustes e usada para confirmar a atualização).
self.addEventListener("message", (e) => {
  if (e.data === "versao") e.source?.postMessage({ versao: VERSAO });
});

const recursos = new Set(ARQUIVOS.map(u => new URL(u, self.registration.scope).href));
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET" || !recursos.has(e.request.url)) return;
  e.respondWith(caches.open(CACHE).then(c => c.match(e.request)).then(r => r || fetch(e.request)));
});
