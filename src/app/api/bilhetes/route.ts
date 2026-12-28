import { NextRequest, NextResponse } from 'next/server';
import { and, desc, eq, gte, inArray, lte } from 'drizzle-orm';
import { z } from 'zod';
import { gradePlayerProp } from '@/lib/analysis/player-prop-grading';
import { db } from '@/lib/db';
import { playerGameStats, playerPropTicketLegs, playerPropTickets } from '@/lib/db/schema';
import { BETBY_PLAYER_PROP_MARKETS } from '@/lib/analysis/player-props';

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
  ticket_date: z.string().optional(),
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

function americanToDecimal(odds: number): number {
  return odds > 0 ? 1 + odds / 100 : 1 + 100 / -odds;
}

type TicketLeg = typeof playerPropTicketLegs.$inferSelect;

function normalizedName(value: string | null | undefined) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .replace(/(?:iii|ii|iv|jr|sr|v)$/, '');
}

function hasKnownTeam(value: string | null | undefined) {
  const team = normalizedName(value);
  return team !== '' && team !== 'timenaoinformado' && team !== 'adversarionaoinformado';
}

function resolveLegacyTeams<T extends TicketLeg>(legs: T[], stats: typeof playerGameStats.$inferSelect[]) {
  return legs.map(leg => {
    if ((hasKnownTeam(leg.player_team) && hasKnownTeam(leg.opponent_team)) || !leg.commence_time) return leg;

    const commenceTime = new Date(leg.commence_time).getTime();
    const playerKey = normalizedName(leg.player_name);
    const candidates = stats
      .filter(row => normalizedName(row.player_name) === playerKey)
      .map(row => ({ row, distance: Math.abs(new Date(row.game_date).getTime() - commenceTime) }))
      .filter(candidate => candidate.row.event_id === leg.event_id || candidate.distance <= 12 * 60 * 60 * 1000)
      .sort((a, b) => {
        const aExactEvent = a.row.event_id === leg.event_id ? 0 : 1;
        const bExactEvent = b.row.event_id === leg.event_id ? 0 : 1;
        return aExactEvent - bExactEvent || a.distance - b.distance;
      });
    const match = candidates[0]?.row;
    if (!match) return leg;

    return {
      ...leg,
      player_team: hasKnownTeam(leg.player_team) ? leg.player_team : match.team,
      opponent_team: hasKnownTeam(leg.opponent_team) ? leg.opponent_team : match.opponent,
    };
  });
}

function ticketOutcome(legs: TicketLeg[]) {
  if (!legs.length || legs.some(leg => leg.result === null || leg.result === 'pending')) return 'pending';
  if (legs.some(leg => leg.result === 'lost')) return 'lost';
  if (legs.every(leg => leg.result === 'void')) return 'void';
  if (legs.every(leg => leg.result === 'push' || leg.result === 'void')) return 'push';
  return 'won';
}

function actualReturn(ticket: typeof playerPropTickets.$inferSelect, legs: TicketLeg[], outcome: string) {
  if (outcome === 'pending') return null;
  const stake = Number(ticket.stake_amount);
  if (outcome === 'lost') return 0;
  if (outcome === 'void' || !legs.some(leg => leg.result === 'won')) return stake;
  if (legs.every(leg => leg.result === 'won') && ticket.potential_return !== null) {
    return Number(ticket.potential_return);
  }
  const winningLegs = legs.filter(leg => leg.result === 'won');
  if (winningLegs.some(leg => leg.american_odds === null)) return null;
  return stake * winningLegs.reduce((total, leg) => total * americanToDecimal(leg.american_odds!), 1);
}

const roundDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/New_York' });
function previousDates() {
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Bahia' }).format(new Date());
  return [1, 2, 3].map(days => new Date(Date.parse(today) - days * 86400000).toISOString().slice(0, 10));
}

async function recentStats(dates: string[]) {
  const rows = await db.select({
    id: playerGameStats.event_id, time: playerGameStats.game_date,
    team: playerGameStats.team, opponent: playerGameStats.opponent,
    player: playerGameStats.player_name, played: playerGameStats.played,
    points: playerGameStats.points, rebounds: playerGameStats.rebounds,
    assists: playerGameStats.assists, threes: playerGameStats.threes,
  }).from(playerGameStats).where(gte(playerGameStats.game_date, new Date(dates[2])));
  return rows.map(row => ({ ...row, date: roundDate.format(row.time) }))
    .filter(row => dates.includes(row.date));
}

export async function GET() {
  try {
    const dates = previousDates();
    const recent = await recentStats(dates);
    const tickets = await db.select().from(playerPropTickets)
      .where(inArray(playerPropTickets.source, ['manual', 'personal']))
      .orderBy(desc(playerPropTickets.created_at));
    const legs = await db.select().from(playerPropTicketLegs);
    const ticketLegs = tickets.flatMap(ticket => legs.filter(leg => leg.ticket_id === ticket.id));
    const unresolvedLegs = ticketLegs.filter(leg =>
      (!hasKnownTeam(leg.player_team) || !hasKnownTeam(leg.opponent_team)) && leg.commence_time,
    );
    const stats = unresolvedLegs.length
      ? await db.select().from(playerGameStats).where(and(
          gte(playerGameStats.game_date, new Date(Math.min(...unresolvedLegs.map(leg => new Date(leg.commence_time!).getTime())) - 12 * 60 * 60 * 1000)),
          lte(playerGameStats.game_date, new Date(Math.max(...unresolvedLegs.map(leg => new Date(leg.commence_time!).getTime())) + 12 * 60 * 60 * 1000)),
        ))
      : [];
    return NextResponse.json({
      dates,
      recentGames: Array.from(new Set(recent.map(row => row.id))).map(id => {
        const roster = recent.filter(row => row.id === id);
        const { date, time, team, opponent } = roster[0];
        return { id, date, time, team, opponent, roster: roster.map(({ player, team }) => ({ player, team })) };
      }),
      tickets: tickets.map(ticket => {
        const ticketLegs = legs
          .filter(leg => leg.ticket_id === ticket.id)
          .sort((a, b) => a.position - b.position);
        const resolvedLegs = resolveLegacyTeams(ticketLegs, stats);
        const outcome = ticketOutcome(ticketLegs);
        return {
          ...ticket,
          legs: resolvedLegs,
          outcome,
          calculated_return: actualReturn(ticket, ticketLegs, outcome),
        };
      }),
    });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Falha ao carregar bilhetes.' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const parsed = ticketSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: 'Confira jogo, jogador, mercado, linha e valor do bilhete.' }, { status: 400 });
    }

    const input = parsed.data;
    const dates = previousDates();
    const day = input.ticket_date;
    if (day !== undefined && !dates.includes(day)) {
      return NextResponse.json({ error: 'Escolha um dos três dias anteriores.' }, { status: 400 });
    }
    const rows = day ? await recentStats(dates) : [];
    const matches = input.legs.map(leg => rows.find(row =>
      row.date === day && row.id === leg.event_id && row.time.getTime() === Date.parse(leg.commence_time)
      && row.team === leg.player_team && row.opponent === leg.opponent_team
      && normalizedName(row.player) === normalizedName(leg.player_name)));
    if (day ? matches.some(row => !row) : input.legs.some(leg => Date.parse(leg.commence_time) < Date.now())) {
      return NextResponse.json({ error: 'Confira a data, a partida e o jogador de cada seleção.' }, { status: 400 });
    }
    const grades = matches.map((row, index) => {
      if (!row) return {};
      const leg = input.legs[index];
      const actual = row.played ? {
        player_points: row.points, player_rebounds: row.rebounds, player_assists: row.assists,
        player_threes: row.threes, player_rebounds_assists: row.rebounds + row.assists,
        player_points_rebounds_assists: row.points + row.rebounds + row.assists,
      }[leg.market] : undefined;
      return { player_name: row.player, actual_value: actual?.toString() ?? null,
        result: gradePlayerProp(leg.selection, leg.line, actual), graded_at: new Date() };
    });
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

    const created = await db.transaction(async tx => {
      const [ticket] = await tx.insert(playerPropTickets).values({
        source: 'manual',
        created_at: day ? new Date(day + 'T12:00:00-03:00') : new Date(),
        kind: input.legs.length > 1 ? 'parlay' : 'single',
        label: input.label || `Bilhete · ${input.legs.length} ${input.legs.length === 1 ? 'seleção' : 'seleções'}`,
        bookmaker: input.bookmaker,
        combined_decimal_odds: combinedOdds?.toFixed(4) ?? null,
        combined_american_odds: combinedOdds === undefined
          ? null
          : decimalToAmerican(combinedOdds),
        stake_amount: input.stake_amount.toFixed(2),
        potential_return: potentialReturn,
      }).returning();

      const insertedLegs = await tx.insert(playerPropTicketLegs).values(input.legs.map((leg, position) => ({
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
        ...grades[position],
        bookmaker: input.bookmaker,
      }))).returning();

      return { ...ticket, legs: insertedLegs };
    });

    return NextResponse.json({ ticket: created }, { status: 201 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Falha ao salvar o bilhete.' }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const body = await request.json();
    const legId = z.string().uuid().safeParse(body.legId);
    const result = z.enum(['won', 'lost', 'push', 'void', 'pending']).safeParse(body.result);
    if (!legId.success || !result.success) {
      return NextResponse.json({ error: 'Resultado inválido.' }, { status: 400 });
    }
    const [leg] = await db.update(playerPropTicketLegs)
      .set({ result: result.data, graded_at: result.data === 'pending' ? null : new Date() })
      .where(eq(playerPropTicketLegs.id, legId.data))
      .returning();
    if (!leg) return NextResponse.json({ error: 'Seleção não encontrada.' }, { status: 404 });
    return NextResponse.json({ leg });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Falha ao atualizar resultado.' }, { status: 500 });
  }
}
