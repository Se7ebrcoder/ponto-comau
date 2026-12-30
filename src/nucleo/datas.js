export const MESES = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
export const SEMANA = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];

export const pad = (n) => String(n).padStart(2, "0");
export const semAcento = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
export const dataDe = (chave) => { const [a, m, d] = chave.split("-").map(Number); return new Date(a, m - 1, d); };
export const dataBR = (c) => `${c.slice(8, 10)}/${c.slice(5, 7)}/${c.slice(0, 4)}`;
export const horaOk = (s) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s || "");

export const chaveData = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const horaAgora = (d = new Date()) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
export const dataExtensa = (d) => d.toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" });
export const curta = (chave) => `${chave.slice(8, 10)}/${chave.slice(5, 7)}`;
