import { NextRequest, NextResponse } from 'next/server';
import postgres from 'postgres';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const ESPN = 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba';
const HEADERS = { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0' };

function normalize(value: unknown) {
  const name = String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const withoutNameSuffix = name.replace(/(?:jr|sr|ii|iii|iv|v)$/, '');
  return withoutNameSuffix === 'losangelesclippers' ? 'laclippers' : withoutNameSuffix;
}

function hasKnownTeam(value: unknown) {
  const team = normalize(value);
  return team !== '' && team !== 'timenaoinformado' && team !== 'adversarionaoinformado';
}

function appDate(offsetDays: number) {
  const date = new Date();
  const local = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bahia', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
  const cursor = new Date(`${local}T00:00:00Z`);
  cursor.setUTCDate(cursor.getUTCDate() + offsetDays);
  return cursor.toISOString().slice(0, 10);
}

function parseMinutes(value: unknown) {
  const raw = String(value ?? '').trim();
  const clock = raw.match(/^(\d+):(\d{1,2})$/);
  if (clock) return Number(clock[1]) + Number(clock[2]) / 60;
  const iso = raw.match(/^PT(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/);
  if (iso) return Number(iso[1] || 0) + Number(iso[2] || 0) / 60;
  return Number(raw) || 0;
}

function parseMadeAttempt(value: unknown) {
  const match = String(value ?? '').trim().match(/^(\d+)[ ]*[-/][ ]*(\d+)$/);
  return match
    ? { made: Number(match[1]), attempted: Number(match[2]) }
    : { made: null, attempted: null };
}

async function json(url: string) {
  const response = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(18000) });
  if (!response.ok) throw new Error(`ESPN HTTP ${response.status}: ${url}`);
  return response.json();
}

async function mapConcurrent<T, R>(items: T[], concurrency: number, task: (item: T) => Promise<R>) {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (nextIndex < items.length) {
      const index = nextIndex++;
      results[index] = await task(items[index]);
    }
  }));
  return results;
}

function extractRows(summary: any, event: any, season: string) {
  const competitors = summary.header?.competitions?.[0]?.competitors || event.competitions?.[0]?.competitors || [];
  const rows: any[] = [];
  for (const entry of summary.boxscore?.players || []) {
    const team = entry.team || {};
    const teamName = team.displayName || team.name || team.abbreviation;
    const boxTeamKeys = [team.id, team.abbreviation, team.displayName, team.name].map(normalize).filter(Boolean);
    const own = competitors.find((c: any) => [c.team?.id, c.team?.abbreviation, c.team?.displayName, c.team?.name]
      .map(normalize).filter(Boolean).some((key: string) => boxTeamKeys.includes(key)));
    const opponent = competitors.find((c: any) => c !== own)?.team || {};
    const group = (entry.statistics || []).find((g: any) => (g.labels || g.keys || []).some((label: string) => ['pts', 'points'].includes(label.toLowerCase())) && Array.isArray(g.athletes));
    if (!group) continue;
    const labels = group.labels || group.keys || [];
    for (const item of group.athletes) {
      const athlete = item.athlete || {};
      const playerName = athlete.displayName || athlete.fullName || athlete.name;
      if (!playerName) continue;
      const stat = (...keys: string[]) => item.stats?.[labels.findIndex((label: string) => keys.includes(label.toLowerCase()))];
      const mins = parseMinutes(stat('min', 'minutes'));
      const fieldGoals = parseMadeAttempt(stat('fg', 'fieldgoals'));
      const threePointerStat = stat('3pt', '3pm', 'threepointfieldgoalsmade');
      const threePointers = parseMadeAttempt(threePointerStat);
      const threeMadeFallback = String(threePointerStat ?? '').match(/^(\d+)/);
      const freeThrows = parseMadeAttempt(stat('ft', 'freethrows'));
      const plusMinusRaw = stat('+/-', 'plusminus', 'plus_minus');
      const numericStat = (...keys: string[]) => Number(stat(...keys)) || 0;
      rows.push({
        season,
        eventId: String(event.id),
        gameDate: new Date(event.date),
        playerId: String(athlete.id || normalize(playerName)),
        playerName,
        team: teamName,
        opponent: opponent.displayName || opponent.name || opponent.abbreviation || '',
        minutes: mins.toFixed(2),
        played: mins > 0,
        points: numericStat('pts', 'points'),
        rebounds: numericStat('reb', 'rebounds', 'totalrebounds'),
        assists: numericStat('ast', 'assists'),
        threes: threePointers.made ?? Number(threeMadeFallback?.[1] || 0),
        fieldGoalsMade: fieldGoals.made,
        fieldGoalsAttempted: fieldGoals.attempted,
        threesAttempted: threePointers.attempted,
        freeThrowsMade: freeThrows.made,
        freeThrowsAttempted: freeThrows.attempted,
        offensiveRebounds: numericStat('oreb', 'offensiverebounds'),
        defensiveRebounds: numericStat('dreb', 'defensiverebounds'),
        steals: numericStat('stl', 'steals'),
        blocks: numericStat('blk', 'blocks'),
        turnovers: numericStat('to', 'turnovers'),
        personalFouls: numericStat('pf', 'fouls', 'personalfouls'),
        plusMinus: plusMinusRaw === undefined || plusMinusRaw === null || plusMinusRaw === ''
          ? null
          : Number(plusMinusRaw),
        sourceUrl: `https://www.espn.com/nba/boxscore/_/gameId/${event.id}`,
      });
    }
  }
  if (!rows.length) throw new Error(`Boxscore sem atletas para ${event.id}`);
  return rows;
}

function actualFor(market: string, row: any): number | undefined {
  if (!row.played) return undefined;
  if (market === 'player_points') return row.points;
  if (market === 'player_rebounds') return row.rebounds;
  if (market === 'player_assists') return row.assists;
  if (market === 'player_threes') return row.threes;
  if (market === 'player_rebounds_assists') return row.rebounds + row.assists;
  if (market === 'player_points_rebounds_assists') return row.points + row.rebounds + row.assists;
  return undefined;
}

function grade(selection: string, line: number, actual: number | undefined) {
  if (actual === undefined) return 'void';
  if (actual === line) return 'push';
  return ((actual > line ? 'Over' : 'Under') === selection) ? 'won' : 'lost';
}

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  return syncPlayerStats([-3, -2, -1, 0]);
}

export async function POST(request: NextRequest) {
  const origin = request.headers.get('origin');
  let sameOrigin = false;
  try { sameOrigin = !!origin && new URL(origin).host === request.headers.get('host'); } catch {}
  if (!sameOrigin || request.headers.get('sec-fetch-site') === 'cross-site' || !request.headers.get('content-type')?.includes('application/json')) {
    return NextResponse.json({ error: 'Origem inválida' }, { status: 403 });
  }
  return syncPlayerStats([-1, 0]);
}

async function syncPlayerStats(offsets: number[]) {
  if (!process.env.DATABASE_URL) return NextResponse.json({ error: 'DATABASE_URL não configurada' }, { status: 500 });

  const seasonStart = process.env.NBA_REGULAR_SEASON_START || '2026-10-20';
  const dates = offsets.map(appDate).filter(date => date >= seasonStart);
  const seasonYear = Number(seasonStart.slice(0, 4));
  const season = `${seasonYear}-${String(seasonYear + 1).slice(-2)}`;
  try {
    const events = new Map<string, any>();
    const boards = await Promise.all(dates.map(async date => {
      const day = date.replaceAll('-', '');
      return json(`${ESPN}/scoreboard?dates=${day}`);
    }));
    for (const board of boards) {
      for (const event of board.events || []) if (event.status?.type?.completed) events.set(String(event.id), event);
    }
    const eventRows = await mapConcurrent(Array.from(events.values()), 8, async event =>
      extractRows(await json(`${ESPN}/summary?event=${encodeURIComponent(event.id)}`), event, season),
    );
    const rows: any[] = [];
    for (const gameRows of eventRows) rows.push(...gameRows);

    const sql = postgres(process.env.DATABASE_URL, { max: 1, connect_timeout: 10, prepare: false });
    let seasonPicksGraded = 0;
    let seasonPicksVoided = 0;
    let personalTicketLegsGraded = 0;
    let personalTicketLegsVoided = 0;
    try {
      await sql.begin(async tx => {
        if (rows.length) {
          const databaseRows = rows.map(row => ({
            season: row.season,
            event_id: row.eventId,
            game_date: row.gameDate,
            player_id: row.playerId,
            player_name: row.playerName,
            team: row.team,
            opponent: row.opponent,
            minutes: row.minutes,
            played: row.played,
            points: row.points,
            rebounds: row.rebounds,
            assists: row.assists,
            threes: row.threes,
            field_goals_made: row.fieldGoalsMade,
            field_goals_attempted: row.fieldGoalsAttempted,
            threes_attempted: row.threesAttempted,
            free_throws_made: row.freeThrowsMade,
            free_throws_attempted: row.freeThrowsAttempted,
            offensive_rebounds: row.offensiveRebounds,
            defensive_rebounds: row.defensiveRebounds,
            steals: row.steals,
            blocks: row.blocks,
            turnovers: row.turnovers,
            personal_fouls: row.personalFouls,
            plus_minus: row.plusMinus,
            source: 'espn-public',
            source_url: row.sourceUrl,
          }));
          const columns = [
            'season', 'event_id', 'game_date', 'player_id', 'player_name', 'team', 'opponent',
            'minutes', 'played', 'points', 'rebounds', 'assists', 'threes', 'field_goals_made',
            'field_goals_attempted', 'threes_attempted', 'free_throws_made', 'free_throws_attempted',
            'offensive_rebounds', 'defensive_rebounds', 'steals', 'blocks', 'turnovers',
            'personal_fouls', 'plus_minus', 'source', 'source_url',
          ] as const;
          for (let offset = 0; offset < databaseRows.length; offset += 400) {
            await tx`
              insert into player_game_stats ${tx(databaseRows.slice(offset, offset + 400), ...columns)}
              on conflict (event_id,player_id) do update set
                game_date=excluded.game_date,player_name=excluded.player_name,team=excluded.team,
                opponent=excluded.opponent,minutes=excluded.minutes,played=excluded.played,
                points=excluded.points,rebounds=excluded.rebounds,assists=excluded.assists,
                threes=excluded.threes,field_goals_made=excluded.field_goals_made,
                field_goals_attempted=excluded.field_goals_attempted,threes_attempted=excluded.threes_attempted,
                free_throws_made=excluded.free_throws_made,free_throws_attempted=excluded.free_throws_attempted,
                offensive_rebounds=excluded.offensive_rebounds,defensive_rebounds=excluded.defensive_rebounds,
                steals=excluded.steals,blocks=excluded.blocks,turnovers=excluded.turnovers,
                personal_fouls=excluded.personal_fouls,plus_minus=excluded.plus_minus,
                source=excluded.source,source_url=excluded.source_url,imported_at=now()`;
          }
        }

        const picks = await tx`select id,player_id,player_team,opponent_team,market,line,selection,commence_time from season_player_picks where season=${season} and result is null and commence_time < now()`;
        const seasonPickUpdates: { id: string; actual_value: number | null; result: string }[] = [];
        for (const pick of picks) {
          const row = rows.filter(item => item.playerId === pick.player_id && normalize(item.team) === normalize(pick.player_team) && normalize(item.opponent) === normalize(pick.opponent_team) && Math.abs(item.gameDate.getTime()-new Date(pick.commence_time).getTime()) <= 12*60*60*1000).sort((a,b) => Math.abs(a.gameDate.getTime()-new Date(pick.commence_time).getTime()) - Math.abs(b.gameDate.getTime()-new Date(pick.commence_time).getTime()))[0];
          if (!row) continue;
          const actual = actualFor(pick.market, row);
          const result = grade(pick.selection, Number(pick.line), actual);
          seasonPickUpdates.push({ id: pick.id, actual_value: actual ?? null, result });
        }
        if (seasonPickUpdates.length) {
          for (const update of seasonPickUpdates) {
            const updated = await tx`
              update season_player_picks
              set actual_value=${update.actual_value},result=${update.result},graded_at=now()
              where id=${update.id} and result is null returning id
            `;
            if (updated.length) {
              if (update.result === 'void') seasonPicksVoided++;
              else seasonPicksGraded++;
            }
          }
        }

        const ticketLegsToGrade = await tx`
          select leg.id, leg.player_name, leg.player_team, leg.opponent_team,
            leg.market, leg.line, leg.selection, leg.commence_time, leg.actual_value, leg.result
          from player_prop_ticket_legs leg
          inner join player_prop_tickets ticket on ticket.id = leg.ticket_id
          where ticket.source in ('manual', 'personal')
            and leg.commence_time < now()
        `;
        const commenceTimes = ticketLegsToGrade
          .map((leg: any) => leg.commence_time ? new Date(leg.commence_time).getTime() : Number.NaN)
          .filter(Number.isFinite);
        const storedPlayerRows = commenceTimes.length
          ? await tx`
              select event_id, game_date, player_name, team, opponent, played,
                points, rebounds, assists, threes
              from player_game_stats
              where game_date >= ${new Date(Math.min(...commenceTimes) - 12 * 60 * 60 * 1000)}
                and game_date <= ${new Date(Math.max(...commenceTimes) + 12 * 60 * 60 * 1000)}
            `
          : [];

        const personalTicketUpdates: { id: string; actual_value: number | null; result: string }[] = [];
        for (const leg of ticketLegsToGrade) {
          const commenceTime = leg.commence_time ? new Date(leg.commence_time).getTime() : Number.NaN;
          if (!Number.isFinite(commenceTime)) continue;
          const playerTeam = normalize(leg.player_team);
          const opponentTeam = normalize(leg.opponent_team);
          const row = storedPlayerRows
            .filter(item => normalize(item.player_name) === normalize(leg.player_name)
              && (!hasKnownTeam(leg.player_team) || normalize(item.team) === playerTeam)
              && (!hasKnownTeam(leg.opponent_team) || normalize(item.opponent) === opponentTeam)
              && Math.abs(new Date(item.game_date).getTime() - commenceTime) <= 12 * 60 * 60 * 1000)
            .sort((a, b) => Math.abs(new Date(a.game_date).getTime() - commenceTime)
              - Math.abs(new Date(b.game_date).getTime() - commenceTime))[0];
          if (!row) continue;

          const actual = actualFor(leg.market, row);
          const result = grade(leg.selection, Number(leg.line), actual);
          const actualMatches = actual === undefined
            ? leg.actual_value === null
            : Number(leg.actual_value) === actual;
          if (leg.result === result && actualMatches) continue;
          personalTicketUpdates.push({ id: leg.id, actual_value: actual ?? null, result });
        }
        if (personalTicketUpdates.length) {
          for (const update of personalTicketUpdates) {
            const updated = await tx`
              update player_prop_ticket_legs
              set actual_value=${update.actual_value},result=${update.result},graded_at=now()
              where id=${update.id} returning id
            `;
            if (updated.length) {
              if (update.result === 'void') personalTicketLegsVoided++;
              else personalTicketLegsGraded++;
            }
          }
        }
      });
    } finally { await sql.end({ timeout: 5 }); }
    return NextResponse.json({
      success: true,
      dates,
      games: events.size,
      rows: rows.length,
      seasonPicksGraded,
      seasonPicksVoided,
      personalTicketLegsGraded,
      personalTicketLegsVoided,
      message: rows.length ? undefined : 'Nenhum boxscore novo; bilhetes pendentes foram conferidos com os dados já salvos.',
    });
  } catch (error) {
    console.error('[sync-season-player-stats]', error);
    return NextResponse.json({ success: false, error: error instanceof Error ? error.message : 'Falha ao sincronizar resultados' }, { status: 500 });
  }
}
