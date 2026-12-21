import { NextRequest, NextResponse } from 'next/server';

export async function GET(request: NextRequest) {
  const id = request.nextUrl.searchParams.get('id') || '';
  const source = request.nextUrl.searchParams.get('source');
  if (!/^\d{1,12}$/.test(id) || (source !== 'nba' && source !== 'espn')) {
    return new NextResponse(null, { status: 400 });
  }
  const url = source === 'espn'
    ? `https://a.espncdn.com/i/headshots/nba/players/full/${id}.png`
    : `https://cdn.nba.com/headshots/nba/latest/260x190/${id}.png`;
  try {
    const image = await fetch(url, { next: { revalidate: 86400 }, signal: AbortSignal.timeout(8000) });
    const contentType = image.headers.get('content-type') || '';
    if (!image.ok || !contentType.startsWith('image/')) return new NextResponse(null, { status: 404 });
    return new NextResponse(await image.arrayBuffer(), {
      headers: { 'Content-Type': contentType, 'Cache-Control': 'public, max-age=86400, stale-while-revalidate=604800' },
    });
  } catch {
    return new NextResponse(null, { status: 404 });
  }
}
