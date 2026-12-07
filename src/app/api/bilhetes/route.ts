import { NextRequest, NextResponse } from 'next/server';
import { desc, eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { playerPropTicketLegs, playerPropTickets } from '@/lib/db/schema';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const tickets = await db.select().from(playerPropTickets).orderBy(desc(playerPropTickets.created_at));
    const legs = await db.select().from(playerPropTicketLegs);
    return NextResponse.json({ tickets: tickets.map(ticket => ({ ...ticket, legs: legs.filter(leg => leg.ticket_id === ticket.id) })) });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : 'Falha ao carregar bilhetes' }, { status: 500 }); }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const legs = Array.isArray(body.legs) ? body.legs : [];
    if (!legs.length || legs.length > 20) return NextResponse.json({ error: 'Informe de 1 a 20 seleções.' }, { status: 400 });
    for (const leg of legs) if (!leg.player_name || !leg.market || !leg.event_id || !Number.isFinite(Number(leg.line)) || !['Over','Under'].includes(leg.selection)) return NextResponse.json({ error: 'Revise os campos de cada seleção.' }, { status: 400 });
    const odds = legs.map((leg: any) => Number(leg.decimal_odds)).filter((n: number) => n > 1);
    const combined = odds.length === legs.length ? odds.reduce((a: number,b: number) => a*b, 1) : null;
    const result = await db.transaction(async tx => {
      const [ticket] = await tx.insert(playerPropTickets).values({ kind: legs.length > 1 ? 'parlay' : 'single', label: String(body.label || 'Bilhete manual').slice(0,100), bookmaker: String(body.bookmaker || 'Manual').slice(0,100), stake_amount: String(Math.max(0, Number(body.stake_amount) || 0)), combined_decimal_odds: combined?.toFixed(4) ?? null, potential_return: combined ? (combined * Math.max(0, Number(body.stake_amount) || 0)).toFixed(2) : null }).returning();
      const inserted = await tx.insert(playerPropTicketLegs).values(legs.map((leg: any, position: number) => ({ ticket_id: ticket.id, position, event_id: String(leg.event_id), commence_time: leg.commence_time ? new Date(leg.commence_time) : null, opponent_team: leg.opponent_team || null, player_name: String(leg.player_name), player_team: leg.player_team || null, market: String(leg.market), line: String(leg.line), selection: String(leg.selection), american_odds: Number.isInteger(Number(leg.american_odds)) ? Number(leg.american_odds) : null, bookmaker: String(leg.bookmaker || body.bookmaker || 'Manual'), bookmaker_key: leg.bookmaker_key || null })) ).returning();
      return { ...ticket, legs: inserted };
    });
    return NextResponse.json({ ticket: result }, { status: 201 });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : 'Falha ao salvar bilhete' }, { status: 500 }); }
}

export async function PATCH(request: NextRequest) {
  try {
    const { legId, result } = await request.json();
    if (!legId || !['won','lost','push','void','pending'].includes(result)) return NextResponse.json({ error: 'Resultado inválido.' }, { status: 400 });
    const [leg] = await db.update(playerPropTicketLegs).set({ result, graded_at: result === 'pending' ? null : new Date() }).where(eq(playerPropTicketLegs.id, legId)).returning();
    if (!leg) return NextResponse.json({ error: 'Seleção não encontrada.' }, { status: 404 });
    return NextResponse.json({ leg });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : 'Falha ao atualizar resultado' }, { status: 500 }); }
}
