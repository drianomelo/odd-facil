import { NextRequest, NextResponse } from 'next/server';
import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { BETBY_PLAYER_PROP_MARKETS } from '@/lib/analysis/player-props';
import { db } from '@/lib/db';
import { playerPropTicketLegs, playerPropTickets } from '@/lib/db/schema';

export const dynamic = 'force-dynamic';

const legSchema = z.object({
  event_id: z.string().trim().min(1).max(100),
  commence_time: z.string().datetime({ offset: true }),
  player_name: z.string().trim().min(1).max(100),
  player_team: z.string().trim().min(1).max(100),
  opponent_team: z.string().trim().min(1).max(100),
  market: z.enum(BETBY_PLAYER_PROP_MARKETS),
  line: z.number().finite(),
  selection: z.enum(['Over', 'Under']),
  decimal_odds: z.number().finite().gt(1).max(100000).optional(),
});

const ticketSchema = z.object({
  label: z.string().trim().max(100).optional(),
  bookmaker: z.string().trim().min(1).max(100),
  stake_amount: z.number().finite().gt(0).max(1000000),
  combined_decimal_odds: z.number().finite().gt(1).max(100000).optional(),
  potential_return: z.number().finite().min(0).max(1000000000).optional(),
  legs: z.array(legSchema).min(1).max(20),
});

function decimalToAmerican(odds: number): number {
  return odds >= 2
    ? Math.round((odds - 1) * 100)
    : -Math.round(100 / (odds - 1));
}

function normalized(value: string | null | undefined) {
  return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function legIdentity(leg: {
  event_id: string;
  player_name: string;
  player_team: string | null;
  opponent_team: string | null;
  market: string;
  line: number | string;
  selection: string;
}) {
  return [
    leg.event_id,
    normalized(leg.player_name),
    normalized(leg.player_team),
    normalized(leg.opponent_team),
    leg.market,
    Number(leg.line),
    leg.selection,
  ].join('|');
}

type RouteContext = { params: { id: string } };

export async function PUT(request: NextRequest, { params }: RouteContext) {
  const idResult = z.string().uuid().safeParse(params.id);
  if (!idResult.success) return NextResponse.json({ error: 'Bilhete inválido.' }, { status: 400 });

  try {
    const parsed = ticketSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: 'Confira jogo, jogador, mercado, linha e valor do bilhete.' }, { status: 400 });
    }

    const input = parsed.data;
    const decimalLegOdds = input.legs.map(leg => leg.decimal_odds);
    const productOdds = decimalLegOdds.every((odds): odds is number => odds !== undefined)
      ? decimalLegOdds.reduce((total, odds) => total * odds, 1)
      : undefined;
    const combinedOdds = input.combined_decimal_odds ?? productOdds;
    const potentialReturn = input.potential_return !== undefined
      ? input.potential_return.toFixed(2)
      : combinedOdds !== undefined
        ? (input.stake_amount * combinedOdds).toFixed(2)
        : null;

    const updated = await db.transaction(async tx => {
      const [ticket] = await tx.select().from(playerPropTickets)
        .where(and(
          eq(playerPropTickets.id, idResult.data),
          inArray(playerPropTickets.source, ['manual', 'personal']),
        ))
        .limit(1);
      if (!ticket) return null;

      const existingLegs = await tx.select().from(playerPropTicketLegs)
        .where(eq(playerPropTicketLegs.ticket_id, ticket.id));
      const oldLegsByIdentity = new Map<string, typeof existingLegs>();
      for (const leg of existingLegs) {
        const key = legIdentity(leg);
        const matches = oldLegsByIdentity.get(key) || [];
        matches.push(leg);
        oldLegsByIdentity.set(key, matches);
      }

      const [updatedTicket] = await tx.update(playerPropTickets).set({
        kind: input.legs.length > 1 ? 'parlay' : 'single',
        label: input.label || `Bilhete · ${input.legs.length} ${input.legs.length === 1 ? 'seleção' : 'seleções'}`,
        bookmaker: input.bookmaker,
        combined_decimal_odds: combinedOdds?.toFixed(4) ?? null,
        combined_american_odds: combinedOdds === undefined ? null : decimalToAmerican(combinedOdds),
        stake_amount: input.stake_amount.toFixed(2),
        potential_return: potentialReturn,
        actual_return: null,
        manual_outcome: null,
      }).where(eq(playerPropTickets.id, ticket.id)).returning();

      const replacementLegs = input.legs.map((leg, position) => {
        const key = legIdentity(leg);
        const previous = oldLegsByIdentity.get(key)?.shift();
        return {
          ticket_id: ticket.id,
          position: position + 1,
          event_id: leg.event_id,
          commence_time: new Date(leg.commence_time),
          opponent_team: leg.opponent_team,
          player_name: leg.player_name,
          player_team: leg.player_team,
          market: leg.market,
          line: String(leg.line),
          selection: leg.selection,
          american_odds: leg.decimal_odds === undefined ? null : decimalToAmerican(leg.decimal_odds),
          bookmaker: input.bookmaker,
          forecast_id: previous?.forecast_id ?? null,
          actual_value: previous?.actual_value ?? null,
          result: previous?.result ?? null,
          graded_at: previous?.graded_at ?? null,
        };
      });

      await tx.delete(playerPropTicketLegs).where(eq(playerPropTicketLegs.ticket_id, ticket.id));
      const legs = await tx.insert(playerPropTicketLegs).values(replacementLegs).returning();
      return { ...updatedTicket, legs };
    });

    if (!updated) return NextResponse.json({ error: 'Bilhete não encontrado.' }, { status: 404 });
    return NextResponse.json({ ticket: updated });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Falha ao editar o bilhete.' }, { status: 500 });
  }
}
