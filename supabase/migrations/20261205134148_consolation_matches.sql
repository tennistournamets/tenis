-- =============================================
-- CONSOLATION MATCHES OUTSIDE THE BRACKET
-- =============================================
-- During a tournament the organizer adds extra matches outside the bracket,
-- usually between players who are already out ("gandarījuma spēles"), now
-- and then a match for a place. They are ordinary matches rows with stage
-- 'consolation' (round 1, match_number in the order they were added, no
-- next_match_id / loser_next_* links) and an optional short caption
-- (matches.label, e.g. "Par 5. vietu", at most 60 characters). They are
-- scheduled, scored (manual and live) and shown like any match, but no
-- standings, advancement, champion or bracket snapshot reads them:
--   * add_consolation_match / delete_consolation_match (owner and editor;
--     a counter only enters their scores, as in any match). Available once
--     the bracket or stage exists, in every format except the padel points
--     formats; deleting is allowed only before the match has started;
--   * standings_rows skips them (get_standings and the snapshot standings);
--   * propagate_winner has nothing to do: they have no links;
--   * write_football_result: a draw stands in a consolation match, and an
--     entered shootout decides it;
--   * tournament_has_results, generate_bracket, generate_round_robin,
--     generate_groups: their results do not lock a redraw and a redraw keeps
--     them while both players are still approved (prune_consolation_matches
--     removes the rest); generate_double_elim and the playoff builder only
--     ever delete their own stages;
--   * rebuild_bracket leaves them out of the bracket_versions snapshot;
--   * tournament_roster_stale ignores them (the field is the structure).
-- New enum values may not be used in the transaction that adds them, so the
-- functions compare stage::text. Safe to re-run.

alter type public.match_stage add value if not exists 'consolation';

alter table public.matches add column if not exists label text;
alter table public.matches drop constraint if exists matches_label_ck;
-- Written without BETWEEN: BETWEEN is stored as nested ANDs that pg_dump prints
-- back as one flat AND, so a restored database would differ (see
-- 20260927171456_venue_check_restorable).
alter table public.matches add constraint matches_label_ck
  check (label is null or (char_length(label) >= 1 and char_length(label) <= 60 and label = btrim(label)));

-- Consolation matches whose players are no longer both in the approved field.
create or replace function public.prune_consolation_matches(p_tournament_id uuid)
returns void
language sql
security definer
set search_path = public
as $$
  delete from matches m
  where m.tournament_id = p_tournament_id
    and m.stage::text = 'consolation'
    and (select count(*) from entries e
         where e.tournament_id = p_tournament_id and e.status = 'approved'
           and e.id in (m.side_a_entry_id, m.side_b_entry_id)) < 2;
$$;
revoke execute on function public.prune_consolation_matches(uuid) from public, anon, authenticated;

-- Adds a consolation match between two approved entries. p_label: optional
-- caption (spaces collapsed, at most 60 characters, empty = none).
create or replace function public.add_consolation_match(
  p_tournament_id uuid,
  p_side_a_entry_id uuid,
  p_side_b_entry_id uuid,
  p_label text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tournament tournaments%rowtype;
  v_label text;
  v_number integer;
  v_id uuid;
begin
  if not is_tournament_admin(p_tournament_id) then
    raise exception 'Not allowed';
  end if;
  select * into v_tournament from tournaments where id = p_tournament_id for update;
  if v_tournament.id is null then
    raise exception 'Tournament not found';
  end if;
  -- After the draw (or the stage) and before the end; the points formats
  -- build their own rounds.
  if format_is_points(v_tournament.format) or v_tournament.status = 'completed'
     or not exists (select 1 from matches m where m.tournament_id = p_tournament_id and m.stage::text <> 'consolation') then
    raise exception using errcode = '22023', message = 'consolation.unavailable';
  end if;
  if p_side_a_entry_id is null or p_side_b_entry_id is null then
    raise exception using errcode = '22023', message = 'consolation.sidesRequired';
  end if;
  if p_side_a_entry_id = p_side_b_entry_id then
    raise exception using errcode = '22023', message = 'consolation.sameEntry';
  end if;
  if (select count(*) from entries e
      where e.tournament_id = p_tournament_id and e.status = 'approved'
        and e.id in (p_side_a_entry_id, p_side_b_entry_id)) <> 2 then
    raise exception using errcode = '22023', message = 'consolation.notApproved';
  end if;
  v_label := nullif(btrim(regexp_replace(coalesce(p_label, ''), '\s+', ' ', 'g')), '');
  if char_length(v_label) > 60 then
    raise exception using errcode = '22023', message = 'consolation.labelTooLong';
  end if;

  select coalesce(max(m.match_number), 0) + 1 into v_number
  from matches m
  where m.tournament_id = p_tournament_id and m.stage::text = 'consolation';

  insert into matches (tournament_id, stage, round_number, match_number,
                       side_a_entry_id, side_b_entry_id, status, label)
  values (p_tournament_id, 'consolation'::match_stage, 1, v_number,
          p_side_a_entry_id, p_side_b_entry_id, 'ready'::match_status, v_label)
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.add_consolation_match(uuid, uuid, uuid, text) from public, anon;
grant execute on function public.add_consolation_match(uuid, uuid, uuid, text) to authenticated;

-- Deletes a consolation match that has not started: no score, no sets, no
-- live scoring under way. Its schedule rows and queued reminders go with it.
create or replace function public.delete_consolation_match(p_match_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_match matches%rowtype;
begin
  select * into v_match from matches where id = p_match_id;
  if v_match.id is null then
    raise exception 'Match not found';
  end if;
  if not is_tournament_admin(v_match.tournament_id) then
    raise exception 'Not allowed';
  end if;
  perform 1 from tournaments where id = v_match.tournament_id for update;
  select * into v_match from matches where id = p_match_id for update;
  if v_match.id is null then
    raise exception 'Match not found';
  end if;
  if v_match.stage::text <> 'consolation' then
    raise exception using errcode = '22023', message = 'consolation.notConsolation';
  end if;
  if v_match.status = 'finished' or v_match.winner_entry_id is not null
     or v_match.side_a_score is not null or v_match.side_b_score is not null
     or v_match.side_a_pens is not null or v_match.side_b_pens is not null
     or exists (select 1 from match_sets where match_id = p_match_id)
     or exists (select 1 from live_scores where match_id = p_match_id and status = 'active') then
    raise exception using errcode = '22023', message = 'consolation.started';
  end if;
  delete from matches where id = p_match_id;
end;
$$;
revoke execute on function public.delete_consolation_match(uuid) from public, anon;
grant execute on function public.delete_consolation_match(uuid) to authenticated;

-- Anything a regeneration would erase: a played (non-BYE) result, a saved
-- score or set, or a live-scoring row. p_stages narrows the check.
-- Consolation matches are outside the structure: a regeneration keeps them.
create or replace function public.tournament_has_results(p_tournament_id uuid, p_stages match_stage[] default null)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from matches m
    where m.tournament_id = p_tournament_id
      and m.stage::text <> 'consolation'
      and (p_stages is null or m.stage = any(p_stages))
      and (
        m.side_a_score is not null or m.side_b_score is not null
        or (m.status = 'finished' and m.side_a_entry_id is not null and m.side_b_entry_id is not null)
        or exists (select 1 from match_sets s where s.match_id = m.id)
        or exists (select 1 from live_scores l where l.match_id = m.id)
      )
  );
$$;
revoke execute on function public.tournament_has_results(uuid, match_stage[]) from public, anon, authenticated;

-- Group and round-robin standings: consolation matches do not count.
create or replace function public.standings_rows(p_tournament_id uuid, p_group_id uuid default null)
returns table (
  entry_id uuid,
  display_name text,
  played integer,
  won integer,
  drawn integer,
  lost integer,
  score_for integer,
  score_against integer,
  diff integer,
  points integer,
  rank integer,
  games_for integer,
  games_against integer,
  games_diff integer
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_sport sport;
  v_cfg jsonb;
  v_win integer;
  v_draw integer;
  v_loss integer;
begin
  select t.sport, coalesce(t.scoring_config, '{}'::jsonb)
    into v_sport, v_cfg
  from tournaments t
  where t.id = p_tournament_id;
  if v_sport is null then
    raise exception 'Tournament not found';
  end if;

  -- points defaults: goals sports use 3/1/0, sets sports 1/0/0; scoring_config may override
  if v_sport in ('tennis', 'padel') then
    v_win := coalesce((v_cfg->>'points_win')::integer, 1);
    v_draw := coalesce((v_cfg->>'points_draw')::integer, 0);
    v_loss := coalesce((v_cfg->>'points_loss')::integer, 0);
  else
    v_win := coalesce((v_cfg->>'points_win')::integer, 3);
    v_draw := coalesce((v_cfg->>'points_draw')::integer, 1);
    v_loss := coalesce((v_cfg->>'points_loss')::integer, 0);
  end if;

  return query
  with participants as (
    select e.id, e.display_name, e.seed_order
    from entries e
    where e.tournament_id = p_tournament_id
      and e.status = 'approved'
      and (
        p_group_id is null
        or e.id in (select ge.entry_id from group_entries ge where ge.group_id = p_group_id)
      )
  ),
  played_matches as (
    select m.*
    from matches m
    where m.tournament_id = p_tournament_id
      and m.status = 'finished'
      and m.stage::text <> 'consolation'
      and (p_group_id is null or m.group_id = p_group_id)
      and m.side_a_entry_id is not null
      and m.side_b_entry_id is not null
  ),
  -- Games per match for the sets family. A deciding match tie-break counts as
  -- one game for its winner, the usual convention for game totals.
  match_games as (
    select ms.match_id,
           sum(case when ms.score_kind = 'match_tiebreak'
                    then case when coalesce(ms.side_a_tiebreak, 0) > coalesce(ms.side_b_tiebreak, 0) then 1 else 0 end
                    else ms.side_a_games end)::integer as a_games,
           sum(case when ms.score_kind = 'match_tiebreak'
                    then case when coalesce(ms.side_b_tiebreak, 0) > coalesce(ms.side_a_tiebreak, 0) then 1 else 0 end
                    else ms.side_b_games end)::integer as b_games
    from match_sets ms
    where ms.match_id in (select pm.id from played_matches pm)
    group by ms.match_id
  ),
  sides as (
    select pm.side_a_entry_id as eid,
           coalesce(pm.side_a_score, 0) as gf,
           coalesce(pm.side_b_score, 0) as ga,
           coalesce(g.a_games, 0) as games_f,
           coalesce(g.b_games, 0) as games_a,
           pm.winner_entry_id
    from played_matches pm left join match_games g on g.match_id = pm.id
    union all
    select pm.side_b_entry_id as eid,
           coalesce(pm.side_b_score, 0) as gf,
           coalesce(pm.side_a_score, 0) as ga,
           coalesce(g.b_games, 0) as games_f,
           coalesce(g.a_games, 0) as games_a,
           pm.winner_entry_id
    from played_matches pm left join match_games g on g.match_id = pm.id
  ),
  agg as (
    select s.eid,
           count(*)::integer as played,
           count(*) filter (where s.winner_entry_id = s.eid)::integer as won,
           count(*) filter (where s.winner_entry_id is null)::integer as drawn,
           count(*) filter (where s.winner_entry_id is not null and s.winner_entry_id <> s.eid)::integer as lost,
           coalesce(sum(s.gf), 0)::integer as score_for,
           coalesce(sum(s.ga), 0)::integer as score_against,
           coalesce(sum(s.games_f), 0)::integer as games_for,
           coalesce(sum(s.games_a), 0)::integer as games_against
    from sides s
    group by s.eid
  ),
  merged as (
    select p.id as entry_id,
           p.display_name,
           p.seed_order,
           coalesce(a.played, 0) as played,
           coalesce(a.won, 0) as won,
           coalesce(a.drawn, 0) as drawn,
           coalesce(a.lost, 0) as lost,
           coalesce(a.score_for, 0) as score_for,
           coalesce(a.score_against, 0) as score_against,
           (coalesce(a.score_for, 0) - coalesce(a.score_against, 0)) as diff,
           (coalesce(a.won, 0) * v_win + coalesce(a.drawn, 0) * v_draw + coalesce(a.lost, 0) * v_loss) as points,
           coalesce(a.games_for, 0) as games_for,
           coalesce(a.games_against, 0) as games_against,
           (coalesce(a.games_for, 0) - coalesce(a.games_against, 0)) as games_diff
    from participants p
    left join agg a on a.eid = p.id
  ),
  -- Head-to-head points, counting only matches between entries tied on total points.
  -- Breaks pairwise/group ties; a circular tie falls through to the differences.
  h2h as (
    select e.entry_id, coalesce(sum(e.pts), 0) as h2h_points
    from (
      select pm.side_a_entry_id as entry_id,
             case when pm.winner_entry_id = pm.side_a_entry_id then v_win
                  when pm.winner_entry_id is null then v_draw
                  else v_loss end as pts
      from played_matches pm
      join merged ma on ma.entry_id = pm.side_a_entry_id
      join merged mb on mb.entry_id = pm.side_b_entry_id
      where ma.points = mb.points
      union all
      select pm.side_b_entry_id as entry_id,
             case when pm.winner_entry_id = pm.side_b_entry_id then v_win
                  when pm.winner_entry_id is null then v_draw
                  else v_loss end as pts
      from played_matches pm
      join merged ma on ma.entry_id = pm.side_a_entry_id
      join merged mb on mb.entry_id = pm.side_b_entry_id
      where ma.points = mb.points
    ) e
    group by e.entry_id
  )
  select mg.entry_id,
         mg.display_name,
         mg.played,
         mg.won,
         mg.drawn,
         mg.lost,
         mg.score_for,
         mg.score_against,
         mg.diff,
         mg.points,
         (row_number() over (
            order by mg.points desc, coalesce(h.h2h_points, 0) desc,
                     mg.diff desc, mg.games_diff desc, mg.score_for desc, mg.games_for desc,
                     mg.seed_order asc nulls last, mg.display_name asc, mg.entry_id asc
         ))::integer as rank,
         mg.games_for,
         mg.games_against,
         mg.games_diff
  from merged mg
  left join h2h h on h.entry_id = mg.entry_id
  order by rank;
end;
$$;
revoke execute on function public.standings_rows(uuid, uuid) from public, anon, authenticated;


-- The field is the structure: a consolation match neither adds to it nor hides a missing entry.
create or replace function public.tournament_roster_stale(p_tournament_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  -- Every format places each approved entry in its first stage (round robin,
  -- groups, round 1 with BYEs), so the entries in matches are the field. A
  -- points format keeps its field in format_config.roster: a resting player
  -- is in no match of the round.
  with keeps_roster as (
    select format_is_points(t.format) and t.format_config ? 'roster' as yes
    from tournaments t where t.id = p_tournament_id
  ),
  playing as (
    select distinct x.entry_id
    from matches m
    cross join lateral unnest(match_participants(m)) x(entry_id)
    where m.tournament_id = p_tournament_id and m.stage::text <> 'consolation'
      and not coalesce((select yes from keeps_roster), false)
    union
    select r.entry_id from unnest(points_roster(p_tournament_id)) r(entry_id)
    where coalesce((select yes from keeps_roster), false)
  ),
  approved as (
    select e.id as entry_id from entries e
    where e.tournament_id = p_tournament_id and e.status = 'approved'
  )
  select exists (select 1 from matches m where m.tournament_id = p_tournament_id and m.stage::text <> 'consolation')
    and (
      exists (select 1 from playing p where not exists (select 1 from approved a where a.entry_id = p.entry_id))
      or exists (select 1 from approved a where not exists (select 1 from playing p where p.entry_id = a.entry_id))
    );
$$;
revoke execute on function public.tournament_roster_stale(uuid) from public, anon, authenticated;

-- Football: a consolation match may end in a draw; an entered shootout decides it.
create or replace function write_football_result(
  p_match_id uuid,
  p_a_goals integer,
  p_b_goals integer,
  p_a_pens integer default null,
  p_b_pens integer default null,
  p_expected_revision integer default null,
  p_defer_bracket boolean default false
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tournament_id uuid;
  v_status tournament_status;
  v_sport sport;
  v_format tournament_format;
  v_stage match_stage;
  v_side_a uuid;
  v_side_b uuid;
  v_prev_winner uuid;
  v_new_winner uuid;
  v_draw_allowed boolean;
begin
  select m.tournament_id, t.status, t.sport, t.format, m.stage,
         m.side_a_entry_id, m.side_b_entry_id, m.winner_entry_id
    into v_tournament_id, v_status, v_sport, v_format, v_stage,
         v_side_a, v_side_b, v_prev_winner
  from matches m
  join tournaments t on t.id = m.tournament_id
  where m.id = p_match_id for update of m;

  if v_tournament_id is null then
    raise exception 'Match not found';
  end if;
  if not can_live_score(v_tournament_id) then
    raise exception 'Not allowed';
  end if;
  if v_sport <> 'football' then
    raise exception 'Goal scores are supported only for football';
  end if;
  if v_status <> 'in_progress'::tournament_status then
    raise exception 'Scores can be entered only after the tournament starts';
  end if;
  if v_side_a is null or v_side_b is null then
    raise exception 'Both sides must be assigned before scoring';
  end if;
  if p_a_goals is null or p_b_goals is null or p_a_goals < 0 or p_b_goals < 0 then
    raise exception 'Valid goal counts required';
  end if;

  if p_expected_revision is null or p_expected_revision<>(select score_revision from matches where id=p_match_id) then
    raise exception using errcode='P0001',message='scoringFlow.conflict';
  end if;
  if (p_a_pens is not null and p_a_pens<0) or (p_b_pens is not null and p_b_pens<0) then raise exception 'Valid penalty counts required'; end if;
  -- A consolation match is outside the bracket: a draw stands, and a
  -- shootout, when entered, decides it.
  v_draw_allowed := (v_format = 'round_robin') or (v_stage = 'group') or (v_stage::text = 'consolation');

  if p_a_goals > p_b_goals then
    v_new_winner := v_side_a;
  elsif p_b_goals > p_a_goals then
    v_new_winner := v_side_b;
  else
    -- tie
    if v_stage::text = 'consolation' and p_a_pens is not null and p_b_pens is not null and p_a_pens <> p_b_pens then
      v_new_winner := case when p_a_pens > p_b_pens then v_side_a else v_side_b end;
    elsif v_draw_allowed then
      v_new_winner := null;
    else
      if p_a_pens is null or p_b_pens is null or p_a_pens = p_b_pens then
        raise exception 'Penalty shootout result required to break a knockout tie';
      end if;
      v_new_winner := case when p_a_pens > p_b_pens then v_side_a else v_side_b end;
    end if;
  end if;

  if not p_defer_bracket and v_prev_winner is distinct from v_new_winner then
    perform assert_score_correction_safe(p_match_id);
  end if;
  if not p_defer_bracket and exists(select 1 from matches where id=p_match_id and stage='group')
     and exists(select 1 from matches where tournament_id=v_tournament_id and stage='winners') then
    raise exception 'scoringFlow.downstreamStarted';
  end if;

  update matches
  set side_a_score = p_a_goals,
      side_b_score = p_b_goals,
      side_a_pens = p_a_pens,
      side_b_pens = p_b_pens,
      winner_entry_id = v_new_winner,
      status = 'finished'::match_status
  where id = p_match_id;

  if not p_defer_bracket and v_prev_winner is not null and v_prev_winner is distinct from v_new_winner then
    perform clear_downstream(p_match_id, v_prev_winner);
  end if;

  if not p_defer_bracket and v_new_winner is not null and v_new_winner is distinct from v_prev_winner then
    perform propagate_winner(p_match_id, v_new_winner);
  end if;

  return v_new_winner;
end;
$$;

-- Round robin: a new schedule keeps the consolation matches of players still in the field.
create or replace function public.generate_round_robin(p_tournament_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_entries uuid[];
begin
  if not is_tournament_admin(p_tournament_id) then
    raise exception 'Not allowed';
  end if;
  perform assert_structure_regenerable(p_tournament_id);

  select array_agg(e.id order by coalesce(e.seed_order, 999999), e.created_at)
    into v_entries
  from entries e
  where e.tournament_id = p_tournament_id
    and e.status = 'approved';

  if coalesce(array_length(v_entries, 1), 0) < 2 then
    raise exception 'At least 2 approved entries required';
  end if;

  delete from match_sets
  where match_id in (select id from matches where tournament_id = p_tournament_id and stage::text <> 'consolation');
  delete from matches where tournament_id = p_tournament_id and stage::text <> 'consolation';
  perform prune_consolation_matches(p_tournament_id);

  perform generate_round_robin_matches(p_tournament_id, v_entries, 'main', null, 0);
end;
$$;

-- Groups: the same for a new group stage.
create or replace function public.generate_groups(
  p_tournament_id uuid,
  p_group_count integer default 2,
  p_advance_per_group integer default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_entries uuid[];
  v_n integer;
  v_g integer;
  v_i integer;
  v_group_ids uuid[] := '{}';
  v_gid uuid;
  v_target integer;
  v_pos integer;
  v_group_members uuid[];
  v_advance integer;
begin
  if not is_tournament_admin(p_tournament_id) then
    raise exception 'Not allowed';
  end if;
  if p_group_count is null or p_group_count < 2 then
    raise exception 'At least 2 groups required';
  end if;
  perform assert_structure_regenerable(p_tournament_id);

  select array_agg(e.id order by coalesce(e.seed_order, 999999), e.created_at)
    into v_entries
  from entries e
  where e.tournament_id = p_tournament_id and e.status = 'approved';

  v_n := coalesce(array_length(v_entries, 1), 0);
  if v_n < p_group_count * 2 then
    raise exception 'Need at least 2 entries per group';
  end if;

  select coalesce(p_advance_per_group, (format_config->>'advance_per_group')::integer, 2)
    into v_advance from tournaments where id = p_tournament_id;
  -- The smallest group has floor(n / groups) entries.
  if v_advance < 1 or v_advance > v_n / p_group_count then
    raise exception using errcode = '22023', message = 'groupsFlow.invalidAdvance';
  end if;
  if p_advance_per_group is not null then
    update tournaments
      set format_config = jsonb_set(coalesce(format_config, '{}'::jsonb), '{advance_per_group}', to_jsonb(p_advance_per_group))
    where id = p_tournament_id
      and (format_config->>'advance_per_group') is distinct from p_advance_per_group::text;
  end if;

  -- wipe existing structure
  delete from match_sets where match_id in (select id from matches where tournament_id = p_tournament_id and stage::text <> 'consolation');
  delete from matches where tournament_id = p_tournament_id and stage::text <> 'consolation';
  delete from groups where tournament_id = p_tournament_id;  -- cascades group_entries
  perform prune_consolation_matches(p_tournament_id);

  -- create groups A, B, C, ...
  for v_g in 0..(p_group_count - 1) loop
    insert into groups (tournament_id, name, group_index)
    values (p_tournament_id, chr(65 + v_g), v_g)
    returning id into v_gid;
    v_group_ids := v_group_ids || v_gid;
  end loop;

  -- snake distribution
  for v_i in 1..v_n loop
    v_pos := ((v_i - 1) / p_group_count);           -- row index (0-based)
    if v_pos % 2 = 0 then
      v_target := ((v_i - 1) % p_group_count);      -- left to right
    else
      v_target := p_group_count - 1 - ((v_i - 1) % p_group_count); -- right to left
    end if;
    insert into group_entries (group_id, entry_id, seed)
    values (v_group_ids[v_target + 1], v_entries[v_i], v_i);
  end loop;

  -- round-robin per group; round_offset keeps round numbers unique across groups
  for v_g in 0..(p_group_count - 1) loop
    select array_agg(ge.entry_id order by ge.seed)
      into v_group_members
    from group_entries ge
    where ge.group_id = v_group_ids[v_g + 1];

    perform generate_round_robin_matches(
      p_tournament_id, v_group_members, 'group', v_group_ids[v_g + 1], v_g * 1000
    );
  end loop;
end;
$$;
revoke execute on function public.generate_groups(uuid, integer, integer) from public;
grant execute on function public.generate_groups(uuid, integer, integer) to authenticated;


-- The bracket snapshot (bracket_versions) holds the bracket only.
create or replace function rebuild_bracket(
  p_tournament_id uuid,
  p_mode draw_mode default 'auto-random',
  p_manual_order uuid[] default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_snapshot jsonb;
begin
  if not is_tournament_admin(p_tournament_id) then
    raise exception 'Not allowed';
  end if;

  -- Take the snapshot under the same lock generate_bracket uses, so a
  -- concurrent rebuild cannot change the bracket between the two.
  perform 1 from tournaments where id = p_tournament_id for update;

  select jsonb_build_object(
    'matches', coalesce((
      select jsonb_agg(row_to_json(m))
      from matches m
      where m.tournament_id = p_tournament_id
        and m.stage::text <> 'consolation'
    ), '[]'::jsonb),
    'match_sets', coalesce((
      select jsonb_agg(row_to_json(ms))
      from match_sets ms
      join matches m on m.id = ms.match_id
      where m.tournament_id = p_tournament_id
        and m.stage::text <> 'consolation'
    ), '[]'::jsonb)
  ) into v_snapshot;

  if v_snapshot->'matches' <> '[]'::jsonb then
    insert into bracket_versions (tournament_id, snapshot)
    values (p_tournament_id, v_snapshot);
  end if;

  perform generate_bracket(p_tournament_id, p_mode, p_manual_order);
end;
$$;

-- generate_bracket: consolation results do not lock a redraw, and a redraw keeps
-- consolation matches whose players are still approved. The rest is unchanged.
create or replace function generate_bracket(
  p_tournament_id uuid,
  p_mode draw_mode default 'auto-random',
  p_manual_order uuid[] default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tournament tournaments%rowtype;
  v_entry_ids uuid[];
  v_ordered_ids uuid[];
  v_slots uuid[] := '{}';
  v_count integer;
  v_bracket_size integer := 1;
  v_rounds integer := 0;
  v_round integer;
  v_match integer;
  v_matches_in_round integer;
  v_match_id uuid;
  v_next_match_id uuid;
  v_side_a uuid;
  v_side_b uuid;
  v_winner uuid;
  v_seed_index integer := 1;
  v_byes integer;
begin
  if not is_tournament_admin(p_tournament_id) then
    raise exception 'Not allowed';
  end if;

  -- One draw at a time per tournament: a concurrent rebuild waits here and
  -- then replaces the committed bracket instead of racing on the unique key.
  select * into v_tournament from tournaments where id = p_tournament_id for update;
  if v_tournament.id is null then
    raise exception 'Tournament not found';
  end if;
  -- Redrawing deletes every bracket match; once play has begun that would
  -- silently erase results (a BYE is not a result). Consolation matches are
  -- outside the bracket: they neither block a redraw nor get deleted by it.
  if v_tournament.status in ('in_progress', 'completed') and (
    exists (
      select 1 from matches m
      where m.tournament_id = p_tournament_id
        and m.stage::text <> 'consolation'
        and (m.side_a_score is not null or m.side_b_score is not null
          or m.side_a_pens is not null or m.side_b_pens is not null
          or (m.status = 'finished' and m.side_a_entry_id is not null and m.side_b_entry_id is not null))
    )
    or exists (select 1 from match_sets s join matches m on m.id = s.match_id
               where m.tournament_id = p_tournament_id and m.stage::text <> 'consolation')
    or exists (select 1 from live_scores l join matches m on m.id = l.match_id
               where l.tournament_id = p_tournament_id and l.status = 'active' and m.stage::text <> 'consolation')
  ) then
    raise exception using errcode = '22023', message = 'drafts.bracketResultsLocked';
  end if;

  select array_agg(e.id)
    into v_entry_ids
  from entries e
  where e.tournament_id = p_tournament_id
    and e.status = 'approved';

  v_count := coalesce(array_length(v_entry_ids, 1), 0);

  if v_count < 2 then
    raise exception 'At least 2 approved entries required';
  end if;

  if p_mode is null then
    raise exception 'Draw mode is required';
  end if;
  if p_manual_order is not null then
    if coalesce(array_ndims(p_manual_order), 1) <> 1
       or exists (select 1 from unnest(p_manual_order) x(id) where x.id is null or not (x.id = any(v_entry_ids)))
       or (select count(*) <> count(distinct id) from unnest(p_manual_order) x(id)) then
      raise exception 'Manual order must contain unique approved entries from this tournament';
    end if;
  end if;

  -- Keep the draw mode with the tournament (format_config.draw_mode): the
  -- pages read it to show seed numbers the way this draw placed the seeds.
  -- Written only when it changes, so redrawing in the same mode keeps the
  -- settings revision.
  update tournaments
    set format_config = coalesce(format_config, '{}'::jsonb) || jsonb_build_object('draw_mode', p_mode::text)
  where id = p_tournament_id
    and v_tournament.format in ('single_elimination', 'double_elimination')
    and (format_config->>'draw_mode') is distinct from p_mode::text;

  if p_mode in ('manual', 'seeded') then
    -- Seed list: a supplied order first, then the rest of the approved field
    -- by seeding (seed_order; unseeded and ties by entry time). The UI sends
    -- NULL and draws the organizer's seeding.
    select coalesce(array_agg(x.id order by x.position), '{}') into v_ordered_ids
    from unnest(p_manual_order) with ordinality x(id, position);

    select coalesce(v_ordered_ids, '{}') || coalesce(array_agg(e.id order by e.seed_order nulls last, e.created_at, e.id), '{}')
      into v_ordered_ids
    from entries e
    where e.tournament_id = p_tournament_id
      and e.status = 'approved'
      and not (e.id = any(coalesce(v_ordered_ids, '{}')));
  else
    select array_agg(e.id order by random())
      into v_ordered_ids
    from entries e
    where e.tournament_id = p_tournament_id
      and e.status = 'approved';
  end if;

  -- Consolation matches stay when the bracket is drawn again, as long as both
  -- players are still in the approved field.
  perform prune_consolation_matches(p_tournament_id);

  -- Double elimination is built by a dedicated generator from first-round
  -- slots (NULL = BYE).
  if v_tournament.format = 'double_elimination' then
    -- Any field size: the draw mode lays out the winners bracket with its
    -- BYEs and generate_double_elim builds the losers bracket around them.
    if p_mode = 'manual' then
      v_ordered_ids := knockout_seeded_slots(v_ordered_ids);
    elsif p_mode = 'seeded' then
      v_ordered_ids := knockout_tennis_slots(v_ordered_ids);
    else
      v_ordered_ids := knockout_random_slots(v_ordered_ids);
    end if;
    perform generate_double_elim(p_tournament_id, v_ordered_ids);
    return;
  end if;

  while v_bracket_size < v_count loop
    v_bracket_size := v_bracket_size * 2;
  end loop;

  v_matches_in_round := v_bracket_size / 2;
  while v_matches_in_round >= 1 loop
    v_rounds := v_rounds + 1;
    v_matches_in_round := v_matches_in_round / 2;
  end loop;

  -- First-round slots, two per match (NULL = BYE).
  if p_mode = 'manual' then
    v_slots := knockout_seeded_slots(v_ordered_ids);
  elsif p_mode = 'seeded' then
    -- Tennis draw: seeds on fixed lines with the BYEs, the rest by lot.
    v_slots := knockout_tennis_slots(v_ordered_ids);
  else
    -- Random draw: give every first-round match a participant, spreading the
    -- BYEs evenly across sibling sections. Integer division decides which
    -- matches get a free pass; the drawn order fills the remaining slots.
    v_matches_in_round := v_bracket_size / 2;
    v_byes := v_bracket_size - v_count;
    for v_match in 1..v_matches_in_round loop
      v_slots := array_append(v_slots, v_ordered_ids[v_seed_index]);
      v_seed_index := v_seed_index + 1;
      if (v_match * v_byes) / v_matches_in_round
         = ((v_match - 1) * v_byes) / v_matches_in_round then
        v_slots := array_append(v_slots, v_ordered_ids[v_seed_index]);
        v_seed_index := v_seed_index + 1;
      else
        v_slots := array_append(v_slots, null::uuid);
      end if;
    end loop;
  end if;

  delete from match_sets
  where match_id in (
    select m.id
    from matches m
    where m.tournament_id = p_tournament_id
      and m.stage::text <> 'consolation'
  );

  delete from matches
  where tournament_id = p_tournament_id
    and stage::text <> 'consolation';

  drop table if exists tmp_match_ids;
  create temporary table tmp_match_ids (
    round_number integer,
    match_number integer,
    match_id uuid
  ) on commit drop;

  for v_round in 1..v_rounds loop
    v_matches_in_round := v_bracket_size / (2 ^ v_round);

    for v_match in 1..v_matches_in_round loop
      insert into matches (
        tournament_id,
        round_number,
        match_number,
        status
      ) values (
        p_tournament_id,
        v_round,
        v_match,
        'pending'::match_status
      )
      returning id into v_match_id;

      insert into tmp_match_ids (round_number, match_number, match_id)
      values (v_round, v_match, v_match_id);
    end loop;
  end loop;

  for v_round in 1..(v_rounds - 1) loop
    v_matches_in_round := v_bracket_size / (2 ^ v_round);

    for v_match in 1..v_matches_in_round loop
      select tmi.match_id
        into v_match_id
      from tmp_match_ids tmi
      where tmi.round_number = v_round
        and tmi.match_number = v_match;

      select tmi.match_id
        into v_next_match_id
      from tmp_match_ids tmi
      where tmi.round_number = v_round + 1
        and tmi.match_number = ((v_match + 1) / 2)::integer;

      update matches
      set next_match_id = v_next_match_id,
          next_slot = case when mod(v_match, 2) = 1 then 'A' else 'B' end
      where id = v_match_id;
    end loop;
  end loop;

  v_matches_in_round := v_bracket_size / 2;
  for v_match in 1..v_matches_in_round loop
    v_side_a := v_slots[2 * v_match - 1];
    v_side_b := v_slots[2 * v_match];

    select tmi.match_id
      into v_match_id
    from tmp_match_ids tmi
    where tmi.round_number = 1
      and tmi.match_number = v_match;

    v_winner := case
      when v_side_a is null then v_side_b
      when v_side_b is null then v_side_a
      else null
    end;

    update matches
    set side_a_entry_id = v_side_a,
        side_b_entry_id = v_side_b,
        winner_entry_id = v_winner,
        status = case
          when v_winner is not null then 'finished'::match_status
          when v_side_a is not null and v_side_b is not null then 'ready'::match_status
          else 'pending'::match_status
        end
    where id = v_match_id;

    if v_winner is not null then
      perform propagate_winner(v_match_id, v_winner);
    end if;
  end loop;
end;
$$;

notify pgrst, 'reload schema';
