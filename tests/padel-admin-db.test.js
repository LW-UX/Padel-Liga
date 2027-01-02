const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const migration = fs.readFileSync(path.join(__dirname, '../supabase/migrations/20270101160000_padel_admin.sql'), 'utf8');

test('PadelAdmin isolates drafts, checks roles and publishes a roster atomically', { skip: !process.env.PGLITE_MODULE }, async t => {
  const { PGlite } = require(process.env.PGLITE_MODULE);
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth; create schema private;
    create function auth.uid() returns uuid language sql as $$select '11111111-1111-4111-8111-111111111111'::uuid$$;
    create table profiles(id uuid,app_role text);
    insert into profiles values(auth.uid(),'player');
    create table seasons(id text primary key,label text,title text,starts_on date,visual_theme text,
      tournament_mode text,qualification_places smallint,predictions_enabled bool,is_active bool,
      results_entry_enabled bool,regular_schedule_locked bool,completed_at timestamptz,counts_for_profile bool default true);
    create table players(id text primary key,display_name text,initials text,company text,initial_elo int);
    create table leagues(season_id text,id text,label text,is_default bool);
    create table season_players(season_id text,league_id text,player_id text references players,start_elo int);
    create table matches(id text,season_id text,match_at timestamptz,counts_for_elo bool,actual_sets text,cancelled_at timestamptz);
    create table match_elo_changes(match_id text,player_id text,new_elo int);
    create table result_proposals(match_id text,status text);
    create function get_admin_player_invitation_options() returns table(player_id text,account_status text)
       language sql as $$ select id,'none'::text from public.players $$;
    insert into players select i::text,'Test '||i,'TT','Club',1000 from generate_series(1,3) i;
    insert into players values ('z','Unrated','U','Club',null);
  `);
  await db.exec(migration);
  await db.exec(fs.readFileSync(path.join(__dirname, '../supabase/migrations/20270101230000_winter_2026_predecessor.sql'), 'utf8'));
  const call = async (fn, ...args) => (await db.query(
    'select public.' + fn + '(' + args.map((_,i) => '$'+(i+1)).join(',') + ') as result', args)).rows[0].result;
  const overview = () => call('padel_admin_overview');
  const id = '11111111-1111-4111-8111-111111111112';
  const save = (rev, input) => call('padel_admin_save', id, rev, input);
  const publish = rev => call('padel_admin_publish', id, rev, true);
  await db.exec('set role anon');
  await assert.rejects(overview,/permission denied/);
  await db.exec('set role authenticated');
  await assert.rejects(overview,/Adminrechte/);
  await assert.rejects(publish(1),/Adminrechte/);
  await db.exec("reset role; update profiles set app_role='admin'; set role authenticated");
  const player = {name:'Anna A.',firma:'Test',initials:'AA',elo:1120,racket:'Test',racketShape:'round',profileEmoji:'👩',handedness:'left'};
  const pid = await call('padel_admin_player',null,0,player);
  assert.equal((await overview()).players.length,5);
  assert.deepEqual(await call('get_padel_player_updates'),[]);
  const doc = {title:'Sommer-Test',kind:'draft',starts_on:'2027-05-01',roster:['1','2','3',pid],
    rules:{format:'league',partners:'rotating',theme:'summer',sets:'tiebreak',scoring:'liga',places:4,
      games:6,tips:true,weight:100,finish:'automatic'}};
  const template = '11111111-1111-4111-8111-111111111113';
  await call('padel_admin_save',template,0,{...doc,kind:'template'});
  const tpl = (await overview()).documents[0];
  assert.deepEqual(tpl.roster,[]);
  assert.equal(tpl.starts_on,null);
  await call('padel_admin_discard',template,1);
  await assert.rejects(save(0,{...doc,roster:['1','1']}),/doppelte/);
  await save(0,{...doc,rules:{...doc.rules,format:'cup'}});
  await assert.rejects(publish(1),/Entwurf/);
  await save(1,{...doc,roster:[...doc.roster,'z']});
  await assert.rejects(publish(2),/Elo/);
  assert.deepEqual((await overview()).seasons,[]);
  assert.deepEqual(await call('get_padel_player_updates'),[]);
  await save(2,doc);
  await assert.rejects(save(2,doc),/geändert/);
  await assert.rejects(publish(2),/Entwurf/);
  await assert.rejects(call('padel_admin_publish',id,3,false),/Zusagen/);
  const sid = await publish(3);
  assert.equal(await publish(3),sid);
  const result = await overview();
  assert.equal(result.seasons.length,1);
  assert.equal(result.seasons[0].active,false);
  assert.ok(result.seasons[0].locked);
  assert.equal(result.seasons[0].roster.length,4);
  assert.equal(result.documents.length,0);
  assert.equal((await call('get_padel_player_updates'))[0].name,player.name);
  await call('padel_admin_player',pid,1,{...player,name:'Anna B.',elo:1450});
  await assert.rejects(call('padel_admin_player',pid,1,player),/geändert/);
  const updated = (await overview()).players.find(row => row.id===pid);
  assert.equal(updated.name,'Anna B.');
  assert.equal(updated.elo,1120);
  await db.exec('set role anon');
  const publicProfile = (await call('get_padel_player_updates'))[0];
  assert.equal(publicProfile.name,updated.name);
  assert.ok(!('elo' in publicProfile || 'account' in publicProfile));
  await db.exec('set role authenticated');
  await assert.rejects(save(3,doc),/veröffentlicht/);
  await assert.rejects(call('padel_admin_discard',id,3),/geändert/);
  await db.exec(`reset role;
    insert into seasons(id,label) values ('2026','Sommer 2026'),('winter-2026','Winter 2026'),('cup-2027','Cup 2027');
    set role authenticated`);
  const seasons = (await overview()).seasons;
  assert.deepEqual(seasons.filter(s => s.source).map(s => [s.id,s.source]), [['winter-2026','2026']]);
  await db.exec("reset role; update profiles set app_role='player'; set role authenticated");
  await assert.rejects(save(3,doc),/Adminrechte/);
  await assert.rejects(call('padel_admin_player',pid,1,player),/Adminrechte/);
});
