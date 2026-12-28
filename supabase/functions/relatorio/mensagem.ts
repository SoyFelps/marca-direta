// Texto do resumo do Telegram. Sem dependências do Deno, para poder ser testado fora dele.
type Contagem = Record<string, number>;
export type Resumo = {
  inicio: string; fim: string; visitas: number; origem: Contagem; aparelho: Contagem;
  funil: { abriram: number; marca: number; ramo: number; nome: number; enviaram: number; whatsapp_direto: number };
  leads: number; leads_estado: Contagem; leads_origem: Contagem;
  fecharam: number; receita: number; sem_resultado: number;
};

// O contador de visitas começou neste dia: antes disso não há com o que comparar.
const INICIO_CONTADOR = "2026-12-28";
const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const NOMES: Record<string, string> = {
  "anuncio google": "anúncio do Google", "busca google": "busca do Google", instagram: "Instagram", facebook: "Facebook",
  whatsapp: "WhatsApp", android: "Android", iphone: "iPhone", "?": "sem DDD",
};
const nome = (chave: string) => NOMES[chave] ?? chave;
const ordenar = (contagem: Contagem) => Object.entries(contagem).sort((a, b) => b[1] - a[1]);

const porcentagens = (contagem: Contagem) => {
  const total = Object.values(contagem).reduce((soma, n) => soma + n, 0);
  return ordenar(contagem).slice(0, 4).map(([k, n]) => `${nome(k)} ${Math.round((100 * n) / total)}%`).join(", ");
};
const quantidades = (contagem: Contagem, limite: number) => {
  const itens = ordenar(contagem);
  const resto = itens.slice(limite).reduce((soma, [, n]) => soma + n, 0);
  return [...itens.slice(0, limite).map(([k, n]) => `${nome(k)} ${n}`), ...(resto ? [`outros ${resto}`] : [])].join(", ");
};
const variacao = (atual: number, anterior: number) => {
  if (!anterior) return "";
  const pct = Math.round((100 * (atual - anterior)) / anterior);
  return ` (${pct > 0 ? "+" : ""}${pct}%, antes ${anterior})`;
};
const dia = (iso: string) => `${Number(iso.slice(8, 10))} de ${MESES[Number(iso.slice(5, 7)) - 1]}`;

export function montarMensagem(periodo: "semana" | "mes", r: Resumo, anterior: Resumo) {
  const titulo = periodo === "semana"
    ? `Resumo da semana: ${dia(r.inicio)} a ${dia(r.fim)}`
    : `Resumo do mês: ${MESES[Number(r.inicio.slice(5, 7)) - 1]} de ${r.inicio.slice(0, 4)}`;
  const linhas = [`<b>${titulo}</b>`, ""];

  if (r.fim < INICIO_CONTADOR) {
    linhas.push("Visitas: o contador ainda não existia neste período.");
  } else {
    const parcial = r.inicio < INICIO_CONTADOR ? ` (contadas só desde ${dia(INICIO_CONTADOR)})` : "";
    linhas.push(`<b>Páginas vistas:</b> ${r.visitas}${parcial}${anterior.inicio > INICIO_CONTADOR ? variacao(r.visitas, anterior.visitas) : ""}`);
    if (Object.keys(r.origem).length) linhas.push(`Origem: ${porcentagens(r.origem)}`);
    if (Object.keys(r.aparelho).length) linhas.push(`Aparelho: ${porcentagens(r.aparelho)}`);

    const f = r.funil;
    linhas.push("", "<b>Formulário</b>", `Abriram: ${f.abriram}`, `Informaram a marca: ${f.marca}`,
      `Informaram o ramo: ${f.ramo}`, `Informaram o nome: ${f.nome}`, `Enviaram: ${f.enviaram}`);
    // Com poucas visitas a "maior perda" seria acaso
    if (f.abriram >= 20) {
      const perdas: Array<[string, number]> = [["antes de informar a marca", f.abriram - f.marca], ["ao pedir o ramo", f.marca - f.ramo],
        ["ao pedir o nome", f.ramo - f.nome], ["ao pedir WhatsApp e e-mail", f.nome - f.enviaram]];
      const [onde, quantos] = perdas.sort((a, b) => b[1] - a[1])[0];
      if (quantos > 0) linhas.push(`Maior perda: ${onde} (${quantos})`);
    }
    linhas.push(`Foram direto ao WhatsApp: ${f.whatsapp_direto}`);
  }

  linhas.push("", `<b>Leads:</b> ${r.leads}${variacao(r.leads, anterior.leads)}`);
  if (r.leads) linhas.push(`Estados: ${quantidades(r.leads_estado, 5)}`, `Origem: ${quantidades(r.leads_origem, 4)}`);
  const receita = Number(r.receita).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  linhas.push("", `<b>Fechamentos marcados no período:</b> ${r.fecharam}${r.fecharam ? `, R$ ${receita}` : ""}`);
  if (r.sem_resultado) linhas.push(`Leads ainda sem resultado marcado (total): ${r.sem_resultado}`);
  return linhas.join("\n");
}
