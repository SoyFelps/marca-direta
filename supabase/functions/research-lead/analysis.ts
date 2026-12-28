// Análise da consulta rápida ao INPI. Sem dependências do Deno, para poder ser testada fora dele.

export type InpiResult = {
  mark_name?: { raw?: string | null };
  process_number?: { raw?: string | null };
  holders?: { raw?: Array<{ name?: string | null }> | null };
  status?: { raw?: string | null };
  specifications?: { raw?: Array<{ nice_class_code?: string | null }> | null };
};

export type Match = {
  name: string;
  process: string;
  classes: string[];
  holder: string;
  status: string;
  active: boolean;
  kind: "identica" | "parecida";
};

export type Analysis = {
  risk: "alto" | "moderado" | "baixo";
  identical_active: number;
  similar_active: number;
  inactive: number;
  matches: Match[];
};

const STOPWORDS = new Set(["a", "o", "as", "os", "e", "de", "da", "do", "das", "dos", "em", "no", "na", "the", "of", "and"]);

// Palavras que descrevem o negócio e, sozinhas, não distinguem uma marca da outra.
const GENERIC = new Set([
  "academia", "advocacia", "agencia", "artesanato", "atelie", "atelier", "bar", "barbearia", "barber", "beauty",
  "bolos", "boutique", "brasil", "burger", "cafe", "cafeteria", "clinica", "comercio", "confeitaria", "construtora",
  "consultoria", "cosmeticos", "delivery", "design", "digital", "distribuidora", "doceria", "doces", "engenharia",
  "escola", "estetica", "estudio", "farmacia", "fashion", "fitness", "food", "grupo", "hamburgueria", "imoveis",
  "industria", "instituto", "joias", "lanches", "loja", "lojas", "ltda", "mercado", "moda", "modas", "moveis",
  "odontologia", "oficina", "padaria", "pet", "petshop", "pizzaria", "restaurante", "salao", "servicos", "shop",
  "solucoes", "store", "studio", "tech", "tecnologia", "transportes", "turismo",
]);

const DEAD_STATUS = /arquivad|extint|nulo|cancelad|caducad|inexistente|^pedido de registro de marca indeferido/i;

const fold = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
export const normalize = (value: string) => fold(value).replace(/[^a-z0-9]+/g, "");
const tokens = (value: string) =>
  fold(value).split(/[^a-z0-9]+/).filter((token) => token && !STOPWORDS.has(token));

function similarity(a: string, b: string) {
  const longest = Math.max(a.length, b.length);
  if (!longest) return 0;
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      current[j] = Math.min(
        previous[j] + 1,
        current[j - 1] + 1,
        previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    previous = current;
  }
  return 1 - previous[b.length] / longest;
}

function isSimilar(brand: string, candidate: string) {
  const brandTokens = tokens(brand);
  const candidateTokens = new Set(tokens(candidate));
  if (!brandTokens.length || !candidateTokens.size) return false;

  // Todas as palavras da marca aparecem na outra ("Café Raízes" x "Raízes Café Gourmet")
  if (brandTokens.every((token) => candidateTokens.has(token))) return true;

  // Iguais depois de tirar as palavras genéricas ("Natura Cosméticos" x "Natura")
  const core = [...new Set(brandTokens.filter((token) => !GENERIC.has(token)))].sort().join(" ");
  const candidateCore = [...candidateTokens].filter((token) => !GENERIC.has(token)).sort().join(" ");
  if (core && core === candidateCore) return true;

  // Grafia muito próxima ("Belleza" x "Beleza")
  const a = normalize(brand);
  const b = normalize(candidate);
  return Math.min(a.length, b.length) >= 5 && similarity(a, b) >= 0.8;
}

export function analyze(brand: string, results: InpiResult[]): Analysis {
  const target = normalize(brand);
  const matches: Match[] = [];

  for (const result of results) {
    const name = String(result.mark_name?.raw ?? "").trim();
    if (!name) continue;
    const identical = target !== "" && normalize(name) === target;
    if (!identical && !isSimilar(brand, name)) continue;
    const status = String(result.status?.raw ?? "").trim() || "não informada";
    matches.push({
      name,
      process: String(result.process_number?.raw ?? ""),
      classes: (result.specifications?.raw ?? []).map((item) => String(item.nice_class_code ?? "")).filter(Boolean),
      holder: (result.holders?.raw ?? []).map((item) => item.name).filter(Boolean).join(", "),
      status,
      active: !DEAD_STATUS.test(status),
      kind: identical ? "identica" : "parecida",
    });
  }

  // Primeiro as que ainda valem; dentro delas, as idênticas.
  const rank = (match: Match) => (match.active ? 0 : 2) + (match.kind === "identica" ? 0 : 1);
  matches.sort((a, b) => rank(a) - rank(b));

  const identicalActive = matches.filter((match) => match.active && match.kind === "identica").length;
  const similarActive = matches.filter((match) => match.active && match.kind === "parecida").length;

  return {
    risk: identicalActive ? "alto" : similarActive ? "moderado" : "baixo",
    identical_active: identicalActive,
    similar_active: similarActive,
    inactive: matches.filter((match) => !match.active).length,
    matches: matches.slice(0, 15),
  };
}
