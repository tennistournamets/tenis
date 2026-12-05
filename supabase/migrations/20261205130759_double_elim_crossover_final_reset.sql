-- =============================================
-- DOUBLE ELIMINATION AS ON A PRINTED BRACKET
-- =============================================
-- 1. Crossed drops into the losers bracket. A loser of upper round r (r >= 2)
--    used to fall into the losers-bracket match with the same number, i.e.
--    next to the players of their own upper half, so a rematch could come at
--    once. Now upper match m drops into losers match ((m - 1) XOR c) + 1, with
--    one constant c per upper round (de_drop_xor). For draws of up to 64
--    lines the constants are those of the classic printed charts
--    (PrintYourBrackets 8 … 64, which their 12, 18 and 24 charts follow too:
--    on 18 with strict seeding L1 meets L10, the upper semifinal losers cross
--    to opposite halves); for bigger draws they put off the first possible
--    rematch as long as possible. Brackets already drawn keep their links.
-- 2. Second grand final "if necessary" (format_config.double_gf_reset). When
--    the lower-bracket finalist wins the grand final, both finalists have
--    lost once and a second final (stage grand_final, round 2) is played.
--    It exists only while it is needed: de_sync_final_reset creates it when
--    the first final goes to the lower-bracket finalist and deletes it (with
--    its schedule and live rows) when a correction or an upstream reset takes
--    that result away. The first final then links to it (winner -> slot B,
--    loser -> slot A, the finalists keep their sides), so result corrections
--    see and reset it like any later match. Off for existing tournaments.
-- Safe to re-run.

-- XOR constant for the losers of upper round p_round in a draw of
-- 2^p_depth lines. Rows 3–6: PrintYourBrackets charts; rows 7–11: the
-- assignment that keeps a rematch impossible for the most losers-bracket
-- rounds; above that, a plain reversal.
create or replace function public.de_drop_xor(p_depth integer, p_round integer)
returns integer
language plpgsql
immutable
set search_path = public
as $$
declare
  v_size integer;
  v_x integer;
begin
  if p_depth is null or p_round is null or p_round < 2 or p_round > p_depth then
    return 0;
  end if;
  v_size := (2 ^ (p_depth - p_round))::integer;
  v_x := (case p_depth
    when 3 then array[1]
    when 4 then array[3, 0]
    when 5 then array[4, 0, 1]
    when 6 then array[4, 6, 1, 1]
    when 7 then array[8, 8, 6, 0, 0]
    when 8 then array[8, 8, 6, 4, 0, 0]
    when 9 then array[16, 16, 12, 8, 5, 0, 0]
    when 10 then array[32, 32, 24, 16, 10, 6, 0, 0]
    when 11 then array[64, 64, 48, 32, 20, 12, 7, 0, 0]
  end)[p_round - 1];
  if v_x is null then
    v_x := case when p_depth > 11 then v_size - 1 else 0 end;
  end if;
  if v_x < 0 or v_x >= v_size then
    return 0;
  end if;
  return v_x;
end;
$$;
revoke execute on function public.de_drop_xor(integer, integer) from public, anon, authenticated;

-- p_slots: first-round slots in bracket order, a power of two long, NULL = BYE
-- (generate_bracket builds them from the draw mode). Two slots and no BYE is
-- the old two-player case.
create or replace function public.generate_double_elim(
  p_tournament_id uuid,
  p_seeds uuid[]
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
  v_entrants integer;
  v_b integer;
  v_k integer := 0;
  v_tmp integer;
  v_r integer;
  v_m integer;
  v_cnt integer;
  v_j integer;
  v_x integer;
  v_id uuid;
  v_nid uuid;
  v_side_a uuid;
  v_side_b uuid;
  v_byes uuid[] := '{}';
  v_bye record;
begin
  v_count := coalesce(array_length(p_seeds, 1), 0);
  v_entrants := (select count(*) from unnest(p_seeds) x where x is not null);
  if v_entrants < 2 then
    raise exception 'At least 2 seeds required';
  end if;
  -- A plain list of entries (no BYE slots) is padded like a random draw.
  if (v_count & (v_count - 1)) <> 0 then
    if v_entrants <> v_count then
      raise exception 'Invalid double elimination slots';
    end if;
    p_seeds := knockout_random_slots(p_seeds);
    v_count := array_length(p_seeds, 1);
  end if;
  v_b := v_count;

  v_tmp := v_b;
  while v_tmp > 1 loop
    v_k := v_k + 1;
    v_tmp := v_tmp / 2;
  end loop;

  delete from match_sets where match_id in (
    select id from matches where tournament_id = p_tournament_id
      and stage in ('winners', 'losers', 'grand_final')
  );
  delete from matches where tournament_id = p_tournament_id
    and stage in ('winners', 'losers', 'grand_final');

  drop table if exists tmp_de;
  create temporary table tmp_de (br text, rnd integer, mno integer, id uuid) on commit drop;

  -- Winners bracket matches
  for v_r in 1..v_k loop
    v_cnt := v_b / (2 ^ v_r);
    for v_m in 1..v_cnt loop
      insert into matches (tournament_id, stage, round_number, match_number, status)
      values (p_tournament_id, 'winners', v_r, v_m, 'pending'::match_status)
      returning id into v_id;
      insert into tmp_de values ('W', v_r, v_m, v_id);
    end loop;
  end loop;

  -- Losers bracket matches: rounds 1..(2k-2)
  if v_k >= 2 then
    for v_r in 1..(2 * v_k - 2) loop
      v_j := (v_r + 1) / 2;
      v_cnt := v_b / (2 ^ (v_j + 1));
      for v_m in 1..v_cnt loop
        insert into matches (tournament_id, stage, round_number, match_number, status)
        values (p_tournament_id, 'losers', v_r, v_m, 'pending'::match_status)
        returning id into v_id;
        insert into tmp_de values ('L', v_r, v_m, v_id);
      end loop;
    end loop;
  end if;

  -- Grand final (the second one, "if necessary", is created only when needed)
  insert into matches (tournament_id, stage, round_number, match_number, status)
  values (p_tournament_id, 'grand_final', 1, 1, 'pending'::match_status)
  returning id into v_id;
  insert into tmp_de values ('GF', 1, 1, v_id);

  -- Winners bracket internal links (winner advances)
  for v_r in 1..(v_k - 1) loop
    v_cnt := v_b / (2 ^ v_r);
    for v_m in 1..v_cnt loop
      select id into v_id from tmp_de where br = 'W' and rnd = v_r and mno = v_m;
      select id into v_nid from tmp_de where br = 'W' and rnd = v_r + 1 and mno = ((v_m + 1) / 2);
      update matches set next_match_id = v_nid,
        next_slot = case when v_m % 2 = 1 then 'A' else 'B' end where id = v_id;
    end loop;
  end loop;
  -- WB final winner -> grand final slot A
  select id into v_id from tmp_de where br = 'W' and rnd = v_k and mno = 1;
  select id into v_nid from tmp_de where br = 'GF';
  update matches set next_match_id = v_nid, next_slot = 'A' where id = v_id;

  if v_k >= 2 then
    -- WB round 1 losers -> LB round 1 (both slots)
    v_cnt := v_b / 2;
    for v_m in 1..v_cnt loop
      select id into v_id from tmp_de where br = 'W' and rnd = 1 and mno = v_m;
      select id into v_nid from tmp_de where br = 'L' and rnd = 1 and mno = ((v_m + 1) / 2);
      update matches set loser_next_match_id = v_nid,
        loser_next_slot = case when v_m % 2 = 1 then 'A' else 'B' end where id = v_id;
    end loop;
    -- WB round i (2..k) losers -> LB minor round (2i-2), slot B. The drop is
    -- crossed: match m goes to ((m - 1) XOR c) + 1, away from the part of the
    -- losers bracket that holds the players m's side has already beaten.
    for v_r in 2..v_k loop
      v_cnt := v_b / (2 ^ v_r);
      v_x := de_drop_xor(v_k, v_r);
      for v_m in 1..v_cnt loop
        select id into v_id from tmp_de where br = 'W' and rnd = v_r and mno = v_m;
        select id into v_nid from tmp_de where br = 'L' and rnd = (2 * v_r - 2) and mno = (((v_m - 1) # v_x) + 1);
        update matches set loser_next_match_id = v_nid, loser_next_slot = 'B' where id = v_id;
      end loop;
    end loop;

    -- LB internal links
    for v_r in 1..(2 * v_k - 3) loop
      v_j := (v_r + 1) / 2;
      v_cnt := v_b / (2 ^ (v_j + 1));
      for v_m in 1..v_cnt loop
        select id into v_id from tmp_de where br = 'L' and rnd = v_r and mno = v_m;
        if v_r % 2 = 1 then
          -- odd round (round1 / major): winner -> next round slot A, same match number
          select id into v_nid from tmp_de where br = 'L' and rnd = v_r + 1 and mno = v_m;
          update matches set next_match_id = v_nid, next_slot = 'A' where id = v_id;
        else
          -- even round (minor): winner pairs into next (major) round
          select id into v_nid from tmp_de where br = 'L' and rnd = v_r + 1 and mno = ((v_m + 1) / 2);
          update matches set next_match_id = v_nid,
            next_slot = case when v_m % 2 = 1 then 'A' else 'B' end where id = v_id;
        end if;
      end loop;
    end loop;
    -- LB final winner -> grand final slot B
    select id into v_id from tmp_de where br = 'L' and rnd = (2 * v_k - 2) and mno = 1;
    select id into v_nid from tmp_de where br = 'GF';
    update matches set next_match_id = v_nid, next_slot = 'B' where id = v_id;
  else
    -- Two players have no losers-bracket round: the WB loser goes directly
    -- to the grand final, opposite the WB winner routed to slot A above.
    select id into v_id from tmp_de where br = 'W' and rnd = 1 and mno = 1;
    select id into v_nid from tmp_de where br = 'GF';
    update matches set loser_next_match_id = v_nid, loser_next_slot = 'B' where id = v_id;
  end if;

  -- Seed winners bracket round 1. A BYE match has no loser: its link to the
  -- losers bracket goes.
  v_cnt := v_b / 2;
  for v_m in 1..v_cnt loop
    v_side_a := p_seeds[2 * v_m - 1];
    v_side_b := p_seeds[2 * v_m];
    select id into v_id from tmp_de where br = 'W' and rnd = 1 and mno = v_m;
    if v_side_a is null or v_side_b is null then
      update matches set side_a_entry_id = v_side_a, side_b_entry_id = v_side_b,
        winner_entry_id = coalesce(v_side_a, v_side_b), status = 'finished'::match_status,
        loser_next_match_id = null, loser_next_slot = null
      where id = v_id;
      v_byes := v_byes || v_id;
    else
      update matches set side_a_entry_id = v_side_a, side_b_entry_id = v_side_b,
        status = 'ready'::match_status where id = v_id;
    end if;
  end loop;

  -- A losers-bracket first-round match fed by two BYE matches would never be
  -- played: drop it (the next round then sees a slot nobody feeds).
  delete from matches d
  where d.id in (select id from tmp_de where br = 'L' and rnd = 1)
    and not exists (select 1 from matches f where f.loser_next_match_id = d.id or f.next_match_id = d.id);

  -- BYE winners move on; the matches they enter resolve their own BYEs.
  for v_bye in select m.id, m.winner_entry_id from matches m where m.id = any(v_byes) order by m.match_number loop
    perform propagate_winner(v_bye.id, v_bye.winner_entry_id);
  end loop;

  drop table if exists tmp_de;
end;
$$;
revoke execute on function public.generate_double_elim(uuid, uuid[]) from public, anon, authenticated;

-- The second grand final follows the first one: it exists exactly while the
-- tournament has the option on and the first final went to the lower-bracket
-- finalist (side B). A played second final is never dropped here: corrections
-- reset it first (reset_correction_descendants), then call this again.
create or replace function public.de_sync_final_reset(p_tournament_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tournament tournaments%rowtype;
  v_first matches%rowtype;
  v_second matches%rowtype;
  v_needed boolean;
  v_played boolean;
begin
  select * into v_tournament from tournaments where id = p_tournament_id;
  if v_tournament.id is null or v_tournament.format is distinct from 'double_elimination' then
    return;
  end if;
  select * into v_first from matches
  where tournament_id = p_tournament_id and stage = 'grand_final' and round_number = 1
  order by match_number limit 1
  for update;
  if v_first.id is null then
    return;
  end if;
  select * into v_second from matches
  where tournament_id = p_tournament_id and stage = 'grand_final' and round_number = 2
  order by match_number limit 1
  for update;
  v_needed := coalesce(v_tournament.format_config->'double_gf_reset' = 'true'::jsonb, false)
    and v_first.side_a_entry_id is not null and v_first.side_b_entry_id is not null
    and v_first.winner_entry_id is not null and v_first.winner_entry_id = v_first.side_b_entry_id;
  v_played := v_second.id is not null and (
    v_second.status = 'finished' or v_second.winner_entry_id is not null
    or v_second.side_a_score is not null or v_second.side_b_score is not null
    or v_second.side_a_pens is not null or v_second.side_b_pens is not null
    or exists (select 1 from match_sets where match_id = v_second.id)
    or exists (select 1 from live_scores where match_id = v_second.id and status = 'active'));

  if v_needed then
    if v_second.id is null then
      insert into matches (tournament_id, stage, round_number, match_number, status, side_a_entry_id, side_b_entry_id)
      values (p_tournament_id, 'grand_final', 2, 1, 'ready'::match_status, v_first.side_a_entry_id, v_first.side_b_entry_id)
      returning * into v_second;
    elsif (v_second.side_a_entry_id, v_second.side_b_entry_id)
          is distinct from (v_first.side_a_entry_id, v_first.side_b_entry_id) then
      if v_played then
        raise exception 'scoringFlow.downstreamStarted';
      end if;
      update matches
      set side_a_entry_id = v_first.side_a_entry_id, side_b_entry_id = v_first.side_b_entry_id,
          status = 'ready'::match_status
      where id = v_second.id;
    end if;
    if (v_first.next_match_id, v_first.next_slot, v_first.loser_next_match_id, v_first.loser_next_slot)
       is distinct from (v_second.id, 'B'::text, v_second.id, 'A'::text) then
      update matches
      set next_match_id = v_second.id, next_slot = 'B', loser_next_match_id = v_second.id, loser_next_slot = 'A'
      where id = v_first.id;
    end if;
  elsif v_second.id is not null and not v_played then
    update matches
    set next_match_id = null, next_slot = null, loser_next_match_id = null, loser_next_slot = null
    where id = v_first.id;
    delete from matches where id = v_second.id;
  end if;
end;
$$;
revoke execute on function public.de_sync_final_reset(uuid) from public, anon, authenticated;

-- propagate_winner: the first grand final of a double elimination has no
-- fixed route; it creates or removes the second final instead.
create or replace function propagate_winner(p_match_id uuid, p_winner_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tournament_id uuid;
  v_next_match_id uuid;
  v_next_slot text;
  v_loser_next_id uuid;
  v_loser_next_slot text;
  v_match_side_a uuid;
  v_match_side_b uuid;
  v_loser uuid;
  v_side_a uuid;
  v_side_b uuid;
begin
  if p_winner_id is null then
    return;
  end if;

  select tournament_id, next_match_id, next_slot, loser_next_match_id, loser_next_slot,
         side_a_entry_id, side_b_entry_id
    into v_tournament_id, v_next_match_id, v_next_slot, v_loser_next_id, v_loser_next_slot,
         v_match_side_a, v_match_side_b
  from matches
  where id = p_match_id
  for update;

  if v_tournament_id is null then
    raise exception 'Match not found';
  end if;
  -- Defend against old or privileged writes containing invalid graph links.
  if not exists (select 1 from entries where id = p_winner_id and tournament_id = v_tournament_id)
     or (p_winner_id is distinct from v_match_side_a and p_winner_id is distinct from v_match_side_b)
     or exists (
       select 1 from entries e
       where e.id in (v_match_side_a, v_match_side_b) and e.tournament_id <> v_tournament_id
     ) then
    raise exception 'Winner or participant does not belong to this tournament match';
  end if;
  if v_next_match_id is not null and not exists (
    select 1 from matches where id = v_next_match_id and tournament_id = v_tournament_id
  ) then
    raise exception 'Next match does not belong to this tournament';
  end if;
  if v_loser_next_id is not null and not exists (
    select 1 from matches where id = v_loser_next_id and tournament_id = v_tournament_id
  ) then
    raise exception 'Loser next match does not belong to this tournament';
  end if;

  -- Even a first result must not replace a participant under a saved result.
  -- All confirmed correction paths clear affected matches before propagation.
  if exists (
    select 1 from matches d
    join (values (v_next_match_id,v_next_slot,p_winner_id),
      (v_loser_next_id,v_loser_next_slot,case when p_winner_id=v_match_side_a then v_match_side_b else v_match_side_a end)) edge(id,slot,entrant)
      on edge.id=d.id
    where edge.entrant is not null
      and (case when edge.slot='A' then d.side_a_entry_id else d.side_b_entry_id end) is distinct from edge.entrant
      and (d.status='finished' or d.winner_entry_id is not null or d.side_a_score is not null or d.side_b_score is not null
        or d.side_a_pens is not null or d.side_b_pens is not null
        or exists(select 1 from match_sets where match_id=d.id)
        or exists(select 1 from live_scores where match_id=d.id and status='active'))
  ) then raise exception 'scoringFlow.downstreamStarted'; end if;

  -- Double elimination, first grand final: the second final ("if necessary")
  -- is played only after a win of the lower-bracket finalist.
  if exists (
    select 1 from matches m join tournaments t on t.id = m.tournament_id
    where m.id = p_match_id and m.stage = 'grand_final' and m.round_number = 1
      and t.format = 'double_elimination'
  ) then
    perform de_sync_final_reset(v_tournament_id);
    return;
  end if;

  -- Double elimination: route the loser to the losers bracket.
  if v_loser_next_id is not null then
    v_loser := case when p_winner_id = v_match_side_a then v_match_side_b else v_match_side_a end;
    if v_loser is not null then
      if v_loser_next_slot = 'A' then
        update matches set side_a_entry_id = v_loser where id = v_loser_next_id;
      else
        update matches set side_b_entry_id = v_loser where id = v_loser_next_id;
      end if;
      select side_a_entry_id, side_b_entry_id into v_side_a, v_side_b
      from matches where id = v_loser_next_id;
      update matches
        set status = case
          when v_side_a is not null and v_side_b is not null then 'ready'::match_status
          else 'pending'::match_status
        end
      where id = v_loser_next_id and status <> 'finished'::match_status;
    end if;
  end if;

  -- Route the winner to the next match.
  if v_next_match_id is not null then
    if v_next_slot = 'A' then
      update matches set side_a_entry_id = p_winner_id where id = v_next_match_id;
    else
      update matches set side_b_entry_id = p_winner_id where id = v_next_match_id;
    end if;

    select side_a_entry_id, side_b_entry_id into v_side_a, v_side_b
    from matches where id = v_next_match_id;

    update matches
      set status = case
        when v_side_a is not null and v_side_b is not null then 'ready'::match_status
        else 'pending'::match_status
      end
    where id = v_next_match_id and status <> 'finished'::match_status;
  end if;

  -- Double elimination: a match reached may have no opponent left to come.
  perform de_resolve_bye(v_next_match_id);
  perform de_resolve_bye(v_loser_next_id);
end;
$$;
revoke execute on function public.propagate_winner(uuid, uuid) from public, anon, authenticated;

-- reset_correction_descendants: a reset that takes the first grand final's
-- result away (or gives it back to the upper-bracket finalist) also removes
-- the second final, which is no longer needed.
create or replace function reset_correction_descendants(p_match_id uuid)
returns void language plpgsql set search_path=public as $$
declare v_ids uuid[]; v_parents uuid[]; r matches%rowtype; v_rules jsonb; v_required integer; v_tid uuid;
begin
  v_ids:=correction_descendants(p_match_id);
  v_parents:=v_ids||p_match_id;
  perform 1 from matches where id=any(v_ids) order by id for update nowait;
  perform 1 from live_scores where match_id=any(v_ids) order by match_id for update nowait;
  if exists(select 1 from live_scores where match_id=any(v_ids) and status='active') then
    raise exception 'scoringFlow.correctionLive';
  end if;
  delete from match_sets where match_id=any(v_ids);
  -- Invalidate only slots fed by this dependency graph. Independent opponents stay.
  update matches target set
    side_a_entry_id=case when exists(select 1 from matches src where src.id=any(v_parents)
      and ((src.next_match_id=target.id and src.next_slot='A') or (src.loser_next_match_id=target.id and src.loser_next_slot='A'))) then null else target.side_a_entry_id end,
    side_b_entry_id=case when exists(select 1 from matches src where src.id=any(v_parents)
      and ((src.next_match_id=target.id and src.next_slot='B') or (src.loser_next_match_id=target.id and src.loser_next_slot='B'))) then null else target.side_b_entry_id end,
    winner_entry_id=null,side_a_score=null,side_b_score=null,side_a_pens=null,side_b_pens=null,status='pending'
  where target.id=any(v_ids);
  select tennis_scoring_rules(t.scoring_config),case when t.set_format='best_of_5' then 3 else 2 end,t.id
    into v_rules,v_required,v_tid from tournaments t join matches m on m.tournament_id=t.id where m.id=p_match_id;
  -- Keep an empty stopped row with an increasing revision. Deleting/recreating
  -- the live row would allow an old request to match a reused revision (ABA).
  update live_scores set state=tennis_live_state(match_id,v_rules,v_required),history='[]',
    status='stopped',revision=revision+1,counter_user_id=null
  where match_id=any(v_ids);
  -- Double elimination: the second grand final exists only while needed.
  perform de_sync_final_reset(v_tid);
end;
$$;
revoke execute on function public.reset_correction_descendants(uuid) from public, anon, authenticated;

-- The organizer switches the second final before the start (wizard: on by
-- default for a new double elimination; older tournaments stay off).
create or replace function public.set_double_elim_final_reset(
  p_tournament_id uuid,
  p_enabled boolean,
  p_expected_revision integer
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old tournaments%rowtype;
  v_new tournaments%rowtype;
begin
  if not is_tournament_admin(p_tournament_id) then
    raise exception 'Not allowed';
  end if;
  select * into v_old from tournaments where id = p_tournament_id for update;
  if v_old.id is null then
    raise exception 'Tournament not found';
  end if;
  if p_expected_revision is null or p_expected_revision <> v_old.settings_revision then
    raise exception 'drafts.conflict';
  end if;
  if v_old.format is distinct from 'double_elimination' then
    raise exception 'drafts.finalResetDoubleElimOnly';
  end if;
  if p_enabled is null then
    raise exception 'Invalid settings';
  end if;
  if v_old.status in ('in_progress', 'completed') then
    raise exception 'drafts.rulesLocked';
  end if;
  update tournaments
  set format_config = coalesce(format_config, '{}'::jsonb) || jsonb_build_object('double_gf_reset', p_enabled)
  where id = p_tournament_id
  returning * into v_new;
  perform de_sync_final_reset(p_tournament_id);
  return jsonb_build_object('id', v_new.id, 'settings_revision', v_new.settings_revision, 'format_config', v_new.format_config);
end;
$$;
revoke execute on function public.set_double_elim_final_reset(uuid, boolean, integer) from public, anon;
grant execute on function public.set_double_elim_final_reset(uuid, boolean, integer) to authenticated;

notify pgrst, 'reload schema';
