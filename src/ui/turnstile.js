let carregamento;

export function carregarTurnstile() {
  if (window.turnstile?.render) return Promise.resolve(window.turnstile);
  if (carregamento) return carregamento;

  carregamento = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    const limite = setTimeout(falhou, 15000);
    function falhou() {
      clearTimeout(limite);
      script.onload = script.onerror = null;
      script.remove();
      carregamento = null;
      reject(new Error("Turnstile indisponível"));
    }
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.async = true;
    script.onerror = falhou;
    script.onload = () => {
      if (!window.turnstile?.render) return falhou();
      clearTimeout(limite);
      resolve(window.turnstile);
    };
    document.head.append(script);
  });
  return carregamento;
}

export function renderizar(elemento, siteKey, aoVerificar, aoFalhar) {
  // A janela pode fechar antes de o script ou a verificação terminar.
  let ativo = true, id;
  function falhou() {
    if (ativo) aoFalhar();
    return true;
  }
  carregarTurnstile().then(api => {
    if (!ativo) return;
    id = api.render(elemento, {
      sitekey: siteKey, theme: "auto", language: "pt-br",
      size: elemento.clientWidth < 300 ? "compact" : "normal",
      "response-field": false, retry: "never",
      callback: token => { if (ativo) aoVerificar(token); },
      "expired-callback": () => { if (ativo) aoVerificar(""); },
      "error-callback": falhou,
    });
  }).catch(falhou);

  return {
    resetar() {
      if (ativo && id != null) window.turnstile.reset(id);
    },
    remover() {
      ativo = false;
      if (id != null) window.turnstile.remove(id);
    },
  };
}
