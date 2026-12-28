import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { analyze, type Analysis, type InpiResult, type Match } from "./analysis.ts";

// Consulta rápida ao INPI, disparada a cada novo lead. O resultado fica salvo no próprio lead
// (research_result e research_report) e segue resumido para o Telegram.
// A pesquisa detalhada continua sendo feita pelo Manus, em paralelo.

type Lead = {
  id: string;
  code?: string | null;
  company_name?: string | null;
  industry?: string | null;
  contact_name?: string | null;
};

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const INPI_SEARCH_URL = "https://api-servicos.busca.inpi.gov.br/api/trademarks/search";
const INPI_LINK = "https://servicos.busca.inpi.gov.br/marcas";
const RISK_LABEL: Record<Analysis["risk"], string> = {
  alto: "ALTO: há marca idêntica em vigor ou em andamento",
  moderado: "MODERADO: há marcas parecidas em vigor ou em andamento",
  baixo: "BAIXO: nenhuma marca idêntica ou parecida ativa na consulta",
};

const getSecretKey = () => {
  const secretKeys = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (secretKeys) {
    try {
      const parsed = JSON.parse(secretKeys);
      if (typeof parsed.default === "string") return parsed.default;
    } catch {
      // Fall through to the legacy variable for older projects.
    }
  }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const html = (value: unknown) =>
  String(value ?? "—").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

async function updateLead(filter: string, values: Record<string, unknown>): Promise<Lead[]> {
  const key = getSecretKey();
  const response = await fetch(`${SUPABASE_URL}/rest/v1/leads?${filter}`, {
    method: "PATCH",
    headers: {
      apikey: key,
      "Content-Type": "application/json",
      Prefer: "return=representation",
    },
    body: JSON.stringify(values),
  });
  if (!response.ok) throw new Error(`Supabase update failed: ${response.status}`);
  return await response.json();
}

async function searchInpi(term: string): Promise<InpiResult[]> {
  const body = JSON.stringify({
    state: { current: 1, resultsPerPage: 50, searchTerm: term, filters: [] },
    queryConfig: {
      search_fields: { mark_name: { weight: 3 } },
      result_fields: {
        mark_name: { raw: {} },
        process_number: { raw: {} },
        holders: { raw: {} },
        status: { raw: {} },
        specifications: { raw: {} },
      },
      facets: {},
    },
  });

  let lastError = "";
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await fetch(INPI_SEARCH_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
        signal: AbortSignal.timeout(15000),
      });
      if (response.ok) {
        const data = await response.json();
        // Resposta em formato inesperado não pode ser lida como "nenhuma marca encontrada".
        if (!Array.isArray(data.results)) throw new Error("unexpected response");
        return data.results;
      }
      lastError = `HTTP ${response.status}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : "network failure";
    }
  }
  throw new Error(`INPI unavailable: ${lastError}`);
}

async function sendTelegram(text: string) {
  const token = Deno.env.get("TELEGRAM_BOT_TOKEN");
  const chatId = Deno.env.get("TELEGRAM_CHAT_ID");
  if (!token || !chatId) throw new Error("Telegram secrets are not configured");
  const response = await fetch(`https://api.telegram.org/bot${encodeURIComponent(token)}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text, parse_mode: "HTML", disable_web_page_preview: true }),
  });
  if (!response.ok) throw new Error(`Telegram API error: ${response.status}`);
}

const describe = (match: Match) =>
  `• ${html(match.name.slice(0, 80))} (${match.kind === "identica" ? "idêntica" : "parecida"}), classe ${
    html(match.classes.join(", ") || "não informada")
  }: ${html(match.status)}. Processo ${html(match.process || "não informado")}`;

function buildReport(lead: Lead, brand: string, analysis: Analysis) {
  const active = analysis.matches.filter((match) => match.active).slice(0, 6);
  return [
    `<b>Consulta rápida INPI: ${html(brand)}</b>`,
    `Ramo: ${html(lead.industry)}${lead.code ? ` | Código: ${html(lead.code)}` : ""}`,
    "",
    `Risco preliminar <b>${RISK_LABEL[analysis.risk]}</b>`,
    `Ativas: ${analysis.identical_active} idêntica(s), ${analysis.similar_active} parecida(s). Inativas: ${analysis.inactive}.`,
    ...(active.length ? ["", ...active.map(describe)] : []),
    "",
    "Triagem automática só pelo nome (50 primeiros resultados), sem comparar a classe com o ramo.",
    `${INPI_LINK}?q=${encodeURIComponent(brand)}`,
  ].join("\n");
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  let id = "";
  try {
    const payload = await req.json();
    id = String(payload?.record?.id ?? "");
  } catch {
    return json({ error: "Invalid JSON payload" }, 400);
  }
  if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ error: "Lead id is required" }, 422);

  // Usa os dados do banco, nunca os do pedido, e só processa cada lead uma vez.
  const [lead] = await updateLead(`id=eq.${id}&research_status=eq.pending`, {
    research_status: "running",
    research_started_at: new Date().toISOString(),
  });
  if (!lead) return json({ ignored: true });

  const brand = String(lead.company_name ?? "").trim();
  try {
    const analysis = analyze(brand, await searchInpi(brand));
    const report = buildReport(lead, brand, analysis);
    // Salva antes de avisar: uma falha no Telegram não pode apagar o resultado.
    await updateLead(`id=eq.${id}`, {
      research_status: "completed",
      research_completed_at: new Date().toISOString(),
      research_result: analysis,
      research_report: report,
      research_error: null,
    });
    await sendTelegram(report).catch((error) => console.error("Telegram failed", error));
    return json({ ok: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown research error";
    console.error("Lead research failed", message);
    await updateLead(`id=eq.${id}`, {
      research_status: "error",
      research_completed_at: new Date().toISOString(),
      research_error: message,
    }).catch((patchError) => console.error("Could not persist research error", patchError));
    await sendTelegram(`Consulta rápida ao INPI falhou para a marca ${html(brand)}. Consulte manualmente.`)
      .catch((telegramError) => console.error("Telegram failed", telegramError));
    return json({ error: "Research failed" }, 502);
  }
});
