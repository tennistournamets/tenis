-- =============================================
-- DRAW MODE KEPT WITH THE TOURNAMENT
-- =============================================
-- generate_bracket (and rebuild_bracket, which calls it; double elimination
-- goes through it to generate_double_elim) stores the draw mode it used in
-- tournaments.format_config.draw_mode: 'auto-random', 'manual' (strict
-- seeding) or 'seeded' (tennis draw). The bracket cards and the participants
-- list show seed numbers by it: every seed after a strict draw, the top seeds
-- after a tennis draw, none after a random draw. Tournaments drawn before
-- this have no value and the pages read the mode back from the first round.
-- The rest of the function is unchanged. Safe to re-run.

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
  -- Redrawing deletes every match; once play has begun that would silently
  -- erase results (a BYE is not a result).
  if v_tournament.status in ('in_progress', 'completed') and (
    exists (
      select 1 from matches m
      where m.tournament_id = p_tournament_id
        and (m.side_a_score is not null or m.side_b_score is not null
          or m.side_a_pens is not null or m.side_b_pens is not null
          or (m.status = 'finished' and m.side_a_entry_id is not null and m.side_b_entry_id is not null))
    )
    or exists (select 1 from match_sets s join matches m on m.id = s.match_id where m.tournament_id = p_tournament_id)
    or exists (select 1 from live_scores l where l.tournament_id = p_tournament_id and l.status = 'active')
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
  );

  delete from matches
  where tournament_id = p_tournament_id;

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
