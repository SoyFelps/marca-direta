// Edge Function "track": contador anônimo de uso do site. Não lê nem grava IP ou identificador.
const ALLOWED_ORIGINS = ["https://marcadireta.com.br", "https://www.marcadireta.com.br"];
const DETAILS: Record<string, string[]> = {
  page_view: [""],
  form_step: ["2", "3", "4"],
  form_submit: [""],
  lead_saved: [""],
  whatsapp_click: ["flutuante", "pos-formulario", "botao"],
  video_play: [""],
};
const SOURCES = ["anuncio google", "busca google", "instagram", "facebook", "whatsapp", "outro site", "direto", "interno"];
const DEVICES = ["android", "iphone", "computador", "outro"];
const BOTS = /bot|crawl|spider|slurp|preview|headless|lighthouse|facebookexternalhit|curl|python/i;

const getSecretKey = () => {
  try {
    const parsed = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "");
    if (typeof parsed.default === "string") return parsed.default;
  } catch {
    // Projetos mais antigos usam a variável abaixo.
  }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
};

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin") ?? "";
  const allowed = ALLOWED_ORIGINS.includes(origin);
  const headers = {
    "Access-Control-Allow-Origin": allowed ? origin : ALLOWED_ORIGINS[0],
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "content-type",
    "Vary": "Origin",
  };
  const reply = (status: number) => new Response(null, { status, headers });

  if (req.method === "OPTIONS") return reply(204);
  if (req.method !== "POST") return reply(405);
  if (!allowed) return reply(403);
  if (BOTS.test(req.headers.get("user-agent") ?? "")) return reply(204);

  let body: Record<string, unknown>;
  try {
    body = JSON.parse((await req.text()).slice(0, 1000));
  } catch {
    return reply(400);
  }
  const event = String(body?.event ?? "");
  const detail = String(body?.detail ?? "");
  const source = String(body?.source ?? "");
  const device = String(body?.device ?? "");
  const page = String(body?.page ?? "");
  // Só valores conhecidos: nada digitado pela pessoa consegue entrar na tabela.
  if (
    !Object.hasOwn(DETAILS, event) || !DETAILS[event].includes(detail) ||
    !SOURCES.includes(source) || !DEVICES.includes(device) ||
    !/^\/[a-z0-9\/._-]{0,100}(#contato)?$/.test(page)
  ) return reply(400);

  const response = await fetch(`${Deno.env.get("SUPABASE_URL")}/rest/v1/site_events`, {
    method: "POST",
    headers: { apikey: getSecretKey(), "Content-Type": "application/json", Prefer: "return=minimal" },
    body: JSON.stringify({ event, detail, source, device, page }),
  });
  if (!response.ok) console.error("site_events insert failed", response.status);
  return reply(response.ok ? 204 : 502);
});
