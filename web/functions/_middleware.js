export async function onRequest({ request, next }) {
  const url = new URL(request.url);
  if (url.hostname.toLowerCase() !== 'tdiab-venue.pages.dev') return next();

  url.protocol = 'https:';
  url.hostname = 'venue.watchtdtv.com';
  url.port = '';
  return Response.redirect(url, 301);
}
