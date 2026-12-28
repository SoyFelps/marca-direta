import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { montarMensagem, type Resumo } from "./mensagem.ts";

// Envia ao Telegram o resumo da última semana ou do último mês completo. Chamada pelo pg_cron.
// A chave que chama esta função é pública: por isso ela não aceita conteúdo e envia cada período uma vez só.

const URL_BASE = `${Deno.env.get("SUPABASE_URL")}/rest/v1`;
const getSecretKey = () => {
  try {
    const parsed = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "");
    if (typeof parsed.default === "string") return parsed.default;
  } catch {
    // Projetos mais antigos usam a variável abaixo.
  }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const banco = (caminho: string, method: string, body?: unknown) =>
  fetch(`${URL_BASE}/${caminho}`, {
    method,
    headers: { apikey: getSecretKey(), "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

async function resumo(periodo: string, atras: number): Promise<Resumo> {
  const response = await banco("rpc/resumo_periodo", "POST", { periodo, atras });
  if (!response.ok) throw new Error(`resumo_periodo: ${response.status}`);
  return await response.json();
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const body = await req.json().catch(() => null);
  const periodo = body?.periodo;
  if (periodo !== "semana" && periodo !== "mes") return json({ error: "Invalid period" }, 422);

  let reserva = "";
  try {
    const [atual, anterior] = await Promise.all([resumo(periodo, 1), resumo(periodo, 2)]);
    const registro = await banco("report_log", "POST", { period: periodo, period_start: atual.inicio });
    if (registro.status === 409) return json({ ignored: true });
    if (!registro.ok) throw new Error(`report_log: ${registro.status}`);
    reserva = `report_log?period=eq.${periodo}&period_start=eq.${atual.inicio}`;

    const token = Deno.env.get("TELEGRAM_BOT_TOKEN") ?? "";
    const response = await fetch(`https://api.telegram.org/bot${encodeURIComponent(token)}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: Deno.env.get("TELEGRAM_CHAT_ID"), text: montarMensagem(periodo, atual, anterior), parse_mode: "HTML" }),
    });
    if (!response.ok) throw new Error(`Telegram: ${response.status}`);
    return json({ ok: true });
  } catch (error) {
    console.error("Report failed", error instanceof Error ? error.message : "unknown");
    if (reserva) await banco(reserva, "DELETE").catch(() => null); // libera a nova tentativa das 8h30
    return json({ error: "Report failed" }, 502);
  }
});
