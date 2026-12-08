import dotenv from 'dotenv';
import postgres from 'postgres';

dotenv.config({ path: '.env.local', quiet: true });

const API_ROOT = 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba';
const HEADERS = {
  Accept: 'application/json',
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/128.0 Safari/537.36',
};

function arg(name) {
  const prefix = `--${name}=`;
  const found = process.argv.find(value => value.startsWith(prefix));
  return found ? found.slice(prefix.length) : undefined;
}

function appDate() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Bahia', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date());
  return Object.fromEntries(parts.map(part => [part.type, part.value]));
}

function assertDate(value, label) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) {
    throw new Error(`${label} deve estar no formato YYYY-MM-DD.`);
  }
}

function seasonFor(date) {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const start = month >= 7 ? year : year - 1;
  return `${start}-${String(start + 1).slice(-2)}`;
}

function number(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function numberOrNull(value) {
  if (value === undefined || value === null || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function minutes(value) {
  const raw = String(value ?? '').trim();
  const clock = raw.match(/^(\d+):(\d{1,2})$/);
  if (clock) return number(clock[1]) + number(clock[2]) / 60;
  const iso = raw.match(/^PT(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/);
  if (iso) return number(iso[1]) + number(iso[2]) / 60;
  return number(raw);
}

function made(value) {
  if (typeof value === 'number') return value;
  const match = String(value ?? '').match(/^(\d+)/);
  return match ? number(match[1]) : 0;
}

function madeAttempt(value) {
  const match = String(value ?? '').trim().match(/^(\d+)[ ]*[-/][ ]*(\d+)$/);
  return match
    ? { made: number(match[1]), attempted: number(match[2]) }
    : { made: null, attempted: null };
}

function normalize(value) {
  const normalized = String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const withoutNameSuffix = normalized.replace(/(?:jr|sr|ii|iii|iv|v)$/, '');
  return withoutNameSuffix === 'losangelesclippers' ? 'laclippers' : withoutNameSuffix;
}

function seasonPickActual(market, row) {
  if (!row.played) return undefined;
  switch (market) {
    case 'player_points': return row.points;
    case 'player_rebounds': return row.rebounds;
    case 'player_assists': return row.assists;
    case 'player_rebounds_assists': return row.rebounds + row.assists;
    case 'player_threes': return row.threes;
    case 'player_points_rebounds_assists': return row.points + row.rebounds + row.assists;
    default: return undefined;
  }
}

function gradeSeasonPick(selection, line, actual) {
  if (actual === undefined) return 'void';
  if (actual === line) return 'push';
  return (actual > line ? 'Over' : 'Under') === selection ? 'won' : 'lost';
}

async function fetchJson(url, label) {
  const response = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw new Error(`${label}: HTTP ${response.status}`);
  return response.json();
}

function finalEvent(event) {
  return event.status?.type?.completed === true;
}

function extractPlayers(summary, event, season) {
  const competitors = summary.header?.competitions?.[0]?.competitors
    || event.competitions?.[0]?.competitors
    || [];
  const boxscoreTeams = summary.boxscore?.players || [];
  const rows = [];
  const sourceUrl = `https://www.espn.com/nba/boxscore/_/gameId/${event.id}`;

  for (const teamEntry of boxscoreTeams) {
    const teamInfo = teamEntry.team || {};
    const teamName = String(teamInfo.displayName || teamInfo.name || teamInfo.abbreviation || '').trim();
    if (!teamName) continue;

    const ownCompetitor = competitors.find(competitor => {
      const team = competitor.team || {};
      return [team.id, team.abbreviation, team.displayName, team.name]
        .map(normalize).filter(Boolean)
        .some(value => [teamInfo.id, teamInfo.abbreviation, teamInfo.displayName, teamInfo.name]
          .map(normalize).filter(Boolean).includes(value));
    });
    const opponent = competitors.find(competitor => competitor !== ownCompetitor)?.team || {};
    const opponentName = String(opponent.displayName || opponent.name || opponent.abbreviation || 'Unknown').trim();

    const statGroup = (teamEntry.statistics || []).find(group =>
      (group.labels || group.keys || []).some(label => ['pts', 'points'].includes(String(label).toLowerCase()))
      && Array.isArray(group.athletes),
    );
    if (!statGroup) continue;
    const labels = statGroup.labels || statGroup.keys || [];

    for (const row of statGroup.athletes || []) {
      const athlete = row.athlete || {};
      const name = String(athlete.displayName || athlete.fullName || athlete.name || '').trim();
      if (!name) continue;
      const values = row.stats || [];
      const stat = (...keys) => {
        const index = labels.findIndex(label => keys.includes(String(label).toLowerCase()));
        return index >= 0 ? values[index] : undefined;
      };
      const playerMinutes = minutes(stat('min', 'minutes'));
      const playerId = String(athlete.id || `${normalize(name)}-${normalize(teamName)}`);
      const fieldGoals = madeAttempt(stat('fg', 'fieldgoals'));
      const threePointers = madeAttempt(stat('3pt', 'threepointfieldgoals'));
      const freeThrows = madeAttempt(stat('ft', 'freethrows'));
      rows.push({
        season,
        eventId: String(event.id),
        gameDate: new Date(event.date),
        playerId,
        playerName: name,
        team: teamName,
        opponent: opponentName,
        minutes: playerMinutes.toFixed(2),
        played: playerMinutes > 0,
        points: Math.round(number(stat('pts', 'points'))),
        rebounds: Math.round(number(stat('reb', 'rebounds', 'totalrebounds'))),
        assists: Math.round(number(stat('ast', 'assists'))),
        threes: threePointers.made ?? made(stat('3pt', '3pm', 'threepointfieldgoalsmade')),
        fieldGoalsMade: fieldGoals.made,
        fieldGoalsAttempted: fieldGoals.attempted,
        threesAttempted: threePointers.attempted,
        freeThrowsMade: freeThrows.made,
        freeThrowsAttempted: freeThrows.attempted,
        offensiveRebounds: Math.round(number(stat('oreb', 'offensiverebounds'))),
        defensiveRebounds: Math.round(number(stat('dreb', 'defensiverebounds'))),
        steals: Math.round(number(stat('stl', 'steals'))),
        blocks: Math.round(number(stat('blk', 'blocks'))),
        turnovers: Math.round(number(stat('to', 'turnovers'))),
        personalFouls: Math.round(number(stat('pf', 'fouls', 'personalfouls'))),
        plusMinus: numberOrNull(stat('+/-', 'plusminus', 'plus_minus')),
        source: 'espn-public',
        sourceUrl,
      });
    }
  }

  if (!rows.length) throw new Error(`ESPN não retornou linhas de jogadores para o jogo ${event.id}.`);
  return rows;
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL não está definida em .env.local.');
  const seasonStart = process.env.NBA_REGULAR_SEASON_START || '2026-10-20';
  const today = appDate();
  const defaultTo = `${today.year}-${today.month}-${today.day}`;
  const from = arg('from') || seasonStart;
  const to = arg('to') || defaultTo;
  assertDate(from, '--from');
  assertDate(to, '--to');
  if (from < seasonStart) throw new Error(`A importação começa em ${seasonStart}, início configurado da temporada regular.`);
  if (from > to) throw new Error('--from não pode ser posterior a --to.');

  const season = seasonFor(from);
  const dates = [];
  for (let cursor = new Date(`${from}T00:00:00Z`), end = new Date(`${to}T00:00:00Z`); cursor <= end; cursor.setUTCDate(cursor.getUTCDate() + 1)) {
    dates.push(cursor.toISOString().slice(0, 10).replaceAll('-', ''));
  }

  const eventsById = new Map();
  const scoreboardConcurrency = 4;
  for (let offset = 0; offset < dates.length; offset += scoreboardConcurrency) {
    const batch = await Promise.all(dates.slice(offset, offset + scoreboardConcurrency).map(date =>
      fetchJson(`${API_ROOT}/scoreboard?dates=${date}`, `ESPN scoreboard ${date}`),
    ));
    for (const body of batch) {
      for (const event of body.events || []) if (finalEvent(event)) eventsById.set(String(event.id), event);
    }
  }

  const events = [...eventsById.values()].sort((a, b) => new Date(a.date) - new Date(b.date));

  const playerRows = [];
  const summaryConcurrency = 4;
  for (let offset = 0; offset < events.length; offset += summaryConcurrency) {
    const batch = await Promise.all(events.slice(offset, offset + summaryConcurrency).map(async event => {
      const summary = await fetchJson(`${API_ROOT}/summary?event=${encodeURIComponent(event.id)}`, `ESPN summary ${event.id}`);
      return extractPlayers(summary, event, season);
    }));
    playerRows.push(...batch.flat());
  }

  const sql = postgres(process.env.DATABASE_URL, { max: 1, connect_timeout: 10, prepare: false });
  let seasonPicksGraded = 0;
  let seasonPicksVoided = 0;
  let personalTicketLegsGraded = 0;
  let personalTicketLegsVoided = 0;
  try {
    await sql.begin(async transaction => {
      for (const row of playerRows) {
        await transaction`
          insert into player_game_stats (
            season, event_id, game_date, player_id, player_name, team, opponent,
            minutes, played, points, rebounds, assists, threes,
            field_goals_made, field_goals_attempted, threes_attempted,
            free_throws_made, free_throws_attempted, offensive_rebounds,
            defensive_rebounds, steals, blocks, turnovers, personal_fouls, plus_minus,
            source, source_url, imported_at
          ) values (
            ${row.season}, ${row.eventId}, ${row.gameDate}, ${row.playerId}, ${row.playerName}, ${row.team}, ${row.opponent},
            ${row.minutes}, ${row.played}, ${row.points}, ${row.rebounds}, ${row.assists}, ${row.threes},
            ${row.fieldGoalsMade}, ${row.fieldGoalsAttempted}, ${row.threesAttempted},
            ${row.freeThrowsMade}, ${row.freeThrowsAttempted}, ${row.offensiveRebounds},
            ${row.defensiveRebounds}, ${row.steals}, ${row.blocks}, ${row.turnovers}, ${row.personalFouls}, ${row.plusMinus},
            ${row.source}, ${row.sourceUrl}, now()
          )
          on conflict (event_id, player_id) do update set
            season = excluded.season,
            game_date = excluded.game_date,
            player_name = excluded.player_name,
            team = excluded.team,
            opponent = excluded.opponent,
            minutes = excluded.minutes,
            played = excluded.played,
            points = excluded.points,
            rebounds = excluded.rebounds,
            assists = excluded.assists,
            threes = excluded.threes,
            field_goals_made = excluded.field_goals_made,
            field_goals_attempted = excluded.field_goals_attempted,
            threes_attempted = excluded.threes_attempted,
            free_throws_made = excluded.free_throws_made,
            free_throws_attempted = excluded.free_throws_attempted,
            offensive_rebounds = excluded.offensive_rebounds,
            defensive_rebounds = excluded.defensive_rebounds,
            steals = excluded.steals,
            blocks = excluded.blocks,
            turnovers = excluded.turnovers,
            personal_fouls = excluded.personal_fouls,
            plus_minus = excluded.plus_minus,
            source = excluded.source,
            source_url = excluded.source_url,
            imported_at = now()
        `;
      }

      const pendingPicks = await transaction`
        select id, player_id, player_team, opponent_team, market, line, selection, commence_time
        from season_player_picks
        where season = ${season} and result is null and commence_time < now()
      `;
      for (const pick of pendingPicks) {
        const matchingRow = playerRows
          .filter(row => row.playerId === pick.player_id
            && normalize(row.team) === normalize(pick.player_team)
            && normalize(row.opponent) === normalize(pick.opponent_team)
            && Math.abs(row.gameDate.getTime() - new Date(pick.commence_time).getTime()) <= 12 * 60 * 60 * 1000)
          .sort((a, b) => Math.abs(a.gameDate.getTime() - new Date(pick.commence_time).getTime())
            - Math.abs(b.gameDate.getTime() - new Date(pick.commence_time).getTime()))[0];
        if (!matchingRow) continue;
        const actual = seasonPickActual(pick.market, matchingRow);
        const result = gradeSeasonPick(pick.selection, Number(pick.line), actual);
        const updated = await transaction`
          update season_player_picks
          set actual_value = ${actual ?? null}, result = ${result}, graded_at = now()
          where id = ${pick.id} and result is null
          returning id
        `;
        if (updated.length) {
          if (result === 'void') seasonPicksVoided++;
          else seasonPicksGraded++;
        }
      }

      const ticketLegsToGrade = await transaction`
        select leg.id, leg.player_name, leg.player_team, leg.opponent_team,
          leg.market, leg.line, leg.selection, leg.commence_time, leg.actual_value, leg.result
        from player_prop_ticket_legs leg
        inner join player_prop_tickets ticket on ticket.id = leg.ticket_id
        where ticket.source in ('manual', 'personal')
          and leg.commence_time < now()
      `;
      const commenceTimes = ticketLegsToGrade
        .map(leg => leg.commence_time ? new Date(leg.commence_time).getTime() : Number.NaN)
        .filter(Number.isFinite);
      const storedPlayerRows = commenceTimes.length
        ? await transaction`
            select event_id, game_date, player_name, team, opponent, played,
              points, rebounds, assists, threes
            from player_game_stats
            where game_date >= ${new Date(Math.min(...commenceTimes) - 12 * 60 * 60 * 1000)}
              and game_date <= ${new Date(Math.max(...commenceTimes) + 12 * 60 * 60 * 1000)}
          `
        : [];

      for (const leg of ticketLegsToGrade) {
        const commenceTime = leg.commence_time ? new Date(leg.commence_time).getTime() : Number.NaN;
        if (!Number.isFinite(commenceTime)) continue;
        const matchingRow = storedPlayerRows
          .filter(row => normalize(row.player_name) === normalize(leg.player_name)
            && (!leg.player_team || normalize(row.team) === normalize(leg.player_team))
            && (!leg.opponent_team || normalize(row.opponent) === normalize(leg.opponent_team))
            && Math.abs(new Date(row.game_date).getTime() - commenceTime) <= 12 * 60 * 60 * 1000)
          .sort((a, b) => Math.abs(new Date(a.game_date).getTime() - commenceTime)
            - Math.abs(new Date(b.game_date).getTime() - commenceTime))[0];
        if (!matchingRow) continue;

        const actual = seasonPickActual(leg.market, matchingRow);
        const result = gradeSeasonPick(leg.selection, Number(leg.line), actual);
        const actualMatches = actual === undefined
          ? leg.actual_value === null
          : Number(leg.actual_value) === actual;
        if (leg.result === result && actualMatches) continue;
        const updated = await transaction`
          update player_prop_ticket_legs
          set actual_value = ${actual ?? null}, result = ${result}, graded_at = now()
          where id = ${leg.id}
          returning id
        `;
        if (updated.length) {
          if (result === 'void') personalTicketLegsVoided++;
          else personalTicketLegsGraded++;
        }
      }

    });
  } finally {
    await sql.end({ timeout: 5 });
  }

  console.log(`Temporada: ${season}`);
  console.log(`Período consultado: ${from} a ${to}`);
  console.log(`Jogos finais importados/atualizados: ${events.length}`);
  console.log(`Linhas de atletas importadas/atualizadas: ${playerRows.length}`);
  console.log(`Previsões da temporada apuradas: ${seasonPicksGraded} (${seasonPicksVoided} anuladas por DNP)`);
  console.log(`Seleções de bilhetes pessoais apuradas: ${personalTicketLegsGraded} (${personalTicketLegsVoided} anuladas por DNP)`);
  console.log('Fonte: placares e boxscores públicos da ESPN; nenhuma chave paga é usada.');
}

main().catch(error => {
  console.error(`Falha ao importar estatísticas da temporada: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
