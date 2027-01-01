const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');

test('Published profiles supplement static data and retain working paths without new HTML files', async () => {
  const window = {
    location: new URL('https://padel.test/'),
    PADEL_PLAYERS: [{ id:'known', name:'Old', searchAliases:['Alias'] }],
    PADEL_SEASONS: [{ id:'2026-winter', databaseId:'winter-2026', route:'wi26', default:true }]
  };
  const ctx = { window, document: {baseURI:window.location.href}, URL, URLSearchParams };
  for (const file of ['admin-catalog.js','season-routing.js']) {
    vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../js',file),'utf8'),ctx);
  }
  const client = {
    rpc: async name => ({ data: name === 'get_public_seasons'
      ? [{id:'winter-2026'},{id:'2027-sommer',label:'Sommer 2027'}]
      : [{id:'known',name:'Updated'},{id:'new',name:'New'}] })
  };
  for (let i=0;i<2;i++) {
    await window.PadelAdminCatalog.players(client);
    await window.PadelAdminCatalog.seasons(client);
  }
  assert.equal(window.PADEL_SEASONS.length,2);
  assert.equal(window.PADEL_PLAYERS.length,2);
  assert.equal(window.PADEL_PLAYERS[0].name,'Updated');
  assert.deepEqual(window.PADEL_PLAYERS[0].searchAliases,['Alias']);
  const routing = window.PadelSeasonRouting;
  assert.equal(routing.getPlayerProfileUrl('2026-winter','known').pathname,'/spieler/known/');
  assert.equal(routing.getPlayerProfileUrl('2026-winter','new').searchParams.get('spielerprofil'),'new');
  assert.equal(routing.getSeasonUrl('2027-sommer','tipp').searchParams.get('saison'),'2027-sommer');
});
