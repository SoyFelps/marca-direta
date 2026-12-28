import "jsr:@supabase/functions-js/edge-runtime.d.ts";

// Avisa no Telegram que chegou um lead. Do pedido, usa só o id: o conteúdo da mensagem vem
// sempre do banco, porque a chave que chama esta função é pública.

type Lead = {
  code?: string | null;
  company_name?: string | null;
  industry?: string | null;
  contact_name?: string | null;
  whatsapp?: string | null;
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
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const html = (value: unknown) =>
  String(value ?? "—")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const botToken = Deno.env.get("TELEGRAM_BOT_TOKEN");
  const chatId = Deno.env.get("TELEGRAM_CHAT_ID");
  if (!botToken || !chatId) {
    console.error("Missing TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID");
    return json({ error: "Telegram secrets are not configured" }, 500);
  }

  let id = "";
  try {
    const payload = await req.json();
    id = String(payload?.record?.id ?? "");
  } catch {
    return json({ error: "Invalid JSON payload" }, 400);
  }
  if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ error: "Lead id is required" }, 422);

  const leadResponse = await fetch(
    `${Deno.env.get("SUPABASE_URL")}/rest/v1/leads?id=eq.${id}&select=*`,
    { headers: { apikey: getSecretKey() } },
  );
  if (!leadResponse.ok) {
    console.error("Lead lookup failed", leadResponse.status);
    return json({ error: "Lead lookup failed" }, 502);
  }
  const [lead] = await leadResponse.json() as Lead[];
  if (!lead) return json({ error: "Lead not found" }, 404);

  const text = [
    "<b>Novo lead</b>",
    `Marca: ${html(lead.company_name)}`,
    `Ramo: ${html(lead.industry)}`,
    `Nome: ${html(lead.contact_name)}`,
    `Contato: ${html(lead.whatsapp)}`,
    ...(lead.code ? [`Código: ${html(lead.code)}`] : []),
  ].join("\n");

  const response = await fetch(
    `https://api.telegram.org/bot${encodeURIComponent(botToken)}/sendMessage`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: "HTML",
        disable_web_page_preview: true,
      }),
    },
  );

  const result = await response.json().catch(() => null);
  if (!response.ok || !result?.ok) {
    console.error("Telegram API error", result);
    return json({ error: "Telegram API error" }, 502);
  }

  return json({ ok: true });
});
