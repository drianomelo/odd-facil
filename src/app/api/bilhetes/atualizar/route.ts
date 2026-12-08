import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return NextResponse.json({ error: 'CRON_SECRET não está configurada no servidor.' }, { status: 503 });
  }

  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) {
    return NextResponse.json({ error: 'Origem da solicitação inválida.' }, { status: 403 });
  }

  try {
    const syncUrl = new URL('/api/cron/sync-season-player-stats', request.url);
    const response = await fetch(syncUrl, {
      headers: { Authorization: `Bearer ${secret}` },
      cache: 'no-store',
      signal: AbortSignal.timeout(58_000),
    });
    const body = await response.json().catch(() => ({ error: 'A rotina retornou uma resposta inválida.' }));
    return NextResponse.json(body, { status: response.status, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return NextResponse.json({
      error: error instanceof Error && error.name === 'TimeoutError'
        ? 'A atualização demorou demais. Tente novamente em instantes.'
        : error instanceof Error ? error.message : 'Não foi possível atualizar os resultados.',
    }, { status: 502 });
  }
}
