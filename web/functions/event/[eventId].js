function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character]);
}

async function unavailable(context) {
  const assets = context.env.ASSETS;
  if (!assets) return new Response('Event unavailable.', { status: 404 });
  const asset = await assets.fetch(new Request(new URL('/', context.request.url), context.request));
  if (!asset.ok) return new Response('Event unavailable.', { status: 404 });
  return new Response(await asset.text(), { status: 404, headers: {
    'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  } });
}

export async function onRequestGet(context) {
  let origin = 'https://watchtdtv.com';
  if (new URL(context.request.url).hostname.endsWith('.pages.dev') && context.env.APP_ENV !== 'staging') {
    return new Response('Event information is temporarily unavailable.', { status: 503 });
  }
  if (context.env.APP_ENV === 'staging') {
    const { STAGING_SUPABASE_PROJECT_REF, PRODUCTION_SUPABASE_PROJECT_REF, EVENT_PUBLIC_ORIGIN,
      STAGING_SUPABASE_ANON_KEY } = context.env;
    try {
      const publicOrigin = new URL(EVENT_PUBLIC_ORIGIN);
      if (!/^[a-z0-9]{20}$/.test(STAGING_SUPABASE_PROJECT_REF || '') ||
          !/^[a-z0-9]{20}$/.test(PRODUCTION_SUPABASE_PROJECT_REF || '') ||
          STAGING_SUPABASE_PROJECT_REF === PRODUCTION_SUPABASE_PROJECT_REF ||
          context.env.SUPABASE_URL !== `https://${STAGING_SUPABASE_PROJECT_REF}.supabase.co` ||
          !STAGING_SUPABASE_ANON_KEY || context.env.SUPABASE_ANON_KEY !== STAGING_SUPABASE_ANON_KEY ||
          STAGING_SUPABASE_ANON_KEY.startsWith('sb_secret_') ||
          publicOrigin.protocol !== 'https:' || !publicOrigin.hostname.endsWith('.pages.dev') ||
          publicOrigin.origin !== EVENT_PUBLIC_ORIGIN) throw new Error('Invalid staging configuration');
      if (STAGING_SUPABASE_ANON_KEY.includes('.')) {
        const encoded = STAGING_SUPABASE_ANON_KEY.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
        const claims = JSON.parse(atob(encoded));
        if (claims.role !== 'anon' || claims.ref !== STAGING_SUPABASE_PROJECT_REF) {
          throw new Error('Invalid staging public key');
        }
      } else if (!STAGING_SUPABASE_ANON_KEY.startsWith('sb_publishable_')) {
        throw new Error('Invalid staging public key');
      }
      origin = publicOrigin.origin;
    } catch {
      return new Response('Event information is temporarily unavailable.', { status: 503 });
    }
  } else if (context.env.APP_ENV && context.env.APP_ENV !== 'production' && context.env.APP_ENV !== 'development') {
    return new Response('Event information is temporarily unavailable.', { status: 503 });
  }
  const id = context.params.eventId;
  if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(id)) {
    return unavailable(context);
  }
  const { SUPABASE_URL, SUPABASE_ANON_KEY, ASSETS } = context.env;
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !ASSETS) {
    return new Response('Event information is temporarily unavailable.', { status: 503 });
  }
  let response;
  try {
    response = await fetch(`${SUPABASE_URL.replace(/\/$/, '')}/rest/v1/rpc/get_public_tdtv_event`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${SUPABASE_ANON_KEY}` },
      body: JSON.stringify({ p_event_id: id })
    });
  } catch {
    return new Response('Event information is temporarily unavailable.', { status: 503 });
  }
  if (!response.ok) return new Response('Event information is temporarily unavailable.', { status: 503 });
  const event = await response.json();
  if (!event) return unavailable(context);
  if (event.id !== id || typeof event.title !== 'string' || typeof event.scheduledStart !== 'string' ||
    Number.isNaN(Date.parse(event.scheduledStart))) return new Response('Event information is temporarily unavailable.', { status: 503 });
  const date = new Intl.DateTimeFormat('en-US', { dateStyle: 'full', timeStyle: 'short', timeZone: 'UTC' })
    .format(new Date(event.scheduledStart));
  const description = [typeof event.gameType === 'string' ? event.gameType : '',
    event.eventType === 'STANDALONE_MATCH' && Array.isArray(event.players)
      ? event.players.map((player) => typeof player?.name === 'string' ? player.name : '').filter(Boolean).join(' vs. ')
      : 'TDTV tournament', `${date} UTC`].filter(Boolean).join(' · ');
  const title = `${event.title} | TDTV`;
  const url = `${origin}/event/${encodeURIComponent(id)}`;
  const image = `${origin}/images/tdtv-network-logo.png`;
  const assetUrl = new URL('/', context.request.url);
  const asset = await ASSETS.fetch(new Request(assetUrl, context.request));
  if (!asset.ok) return new Response('Event information is temporarily unavailable.', { status: 503 });
  const html = await asset.text();
  const tags = [
    `<meta property="og:title" content="${escapeHtml(title)}">`,
    `<meta property="og:description" content="${escapeHtml(description)}">`,
    '<meta property="og:type" content="website">',
    `<meta property="og:url" content="${escapeHtml(url)}">`,
    `<meta property="og:image" content="${escapeHtml(image)}">`,
    '<meta property="og:site_name" content="TDTV">',
    '<meta name="twitter:card" content="summary_large_image">',
    `<meta name="twitter:title" content="${escapeHtml(title)}">`,
    `<meta name="twitter:description" content="${escapeHtml(description)}">`,
    `<meta name="twitter:image" content="${escapeHtml(image)}">`,
    `<link rel="canonical" href="${escapeHtml(url)}">`
  ].join('\n');
  const rendered = html.replace(/<title>[^<]*<\/title>/i, `<title>${escapeHtml(title)}</title>`)
    .replace(/<meta name="description"[^>]*>/i, `<meta name="description" content="${escapeHtml(description)}">`)
    .replace('</head>', `${tags}\n</head>`);
  return new Response(rendered, { headers: {
    'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'
  } });
}
