import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { libraryPageQuery, libraryPageResult, applyLibraryPatch } from './src/routes/linkLibraryQueries.js';

test('SQL paginado: propietario obligatorio, parámetros seguros, filtros, orden y tamaño limitado', () => {
  const q = libraryPageQuery('user1', {
    folderId: 'news', search: "x' OR 1=1 --", onlyFavorites: 'true', excludeNewsSources: 'true',
    linkType: 'newsArticle', newsSort: 'createdAsc', page: '2', limit: '40'
  });
  assert.match(q.sql, /WHERE owner_id = \$1 AND NOT archived/);
  assert.match(q.sql, /created_at ASC, ordinal ASC/);
  assert.match(q.sql, /LIMIT \$\d+ OFFSET \$\d+/);
  assert.ok(!q.sql.includes("x' OR"));
  assert.deepEqual(q.values, ['user1','news','newsArticle',"x' OR 1=1 --",40,80]);
  assert.equal(libraryPageQuery('user1',{limit:100000}).limit,600);
  assert.equal(libraryPageQuery('user1',{page:-2}).page,0);
  assert.deepEqual(libraryPageResult({total:82,items:[]},2,40), {
    items:[], page:2, pageSize:40, total:82,totalPages:3,isDone:true,continueCursor:null
  });
});

test('PATCH parcial conserva datos, alterna favorito y elimina categoría sin cambiar identidad', () => {
  const original = {_id:'x', favorite:false, folderId:'f', extra:{v:1}, status:'reviewed'};
  const item = applyLibraryPatch(original, {toggleFavorite:true, unset:['folderId','_id'],
    patch:{status:'pending', _id:'bad', owner_id:'other'}}, 123);
  assert.deepEqual(item,{_id:'x',favorite:true,extra:{v:1},status:'pending',updatedAt:123});
  assert.equal(original.favorite,false);
  assert.throws(()=>applyLibraryPatch(original,{patch:{url:'javascript:alert(1)'}}));
});

test('Cliente: paginación remota, caché, mutación pequeña e invalidación; nunca GET global al navegar', async () => {
  const calls = [];
  const page = {items:[{_id:'link_1',favorite:false}],total:15000,totalPages:188};
  let favorite=false;
  const mock = { async request(path,options) {
    calls.push({path,options});
    if (path.endsWith('/folders')) return {initialized:false,items:[]};
    if (path.includes('/links?')) return {...page,items:[{_id:'link_1',favorite}]};
    if (options.method === 'PATCH') { favorite=!favorite; return {_id:'link_1',favorite}; }
    if (options.method === 'POST' && path.endsWith('/links')) return {linkId:'new',existing:false};
    if (path.endsWith('/by-ids')) return [];
    if (path.endsWith('/hashtags')) return [];
    throw new Error('Unexpected request: '+path);
  }};
  let source = await readFile(new URL('../../src/services/libraryJsonApi.js',import.meta.url), 'utf8');
  source = source.replace(/^import .*;$/gm,'') + '\nexport function __setMock(mock){ globalThis.apiClient=mock; }';
  const module = await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
  module.__setMock(mock);
  const api=module.createPostgresLibraryApi(()=> 'token');
  const [folders, p1, p2] = await Promise.all([api.listFolders(),api.list({page:0,limit:80}),api.list({page:0,limit:80})]);
  assert.ok(folders.length>0);
  assert.equal(p1.total,15000);
  assert.equal(p1,p2);
  assert.equal(calls.length,2);
  await api.list({page:0,limit:80});
  assert.equal(calls.length,2);
  await api.list({page:1,limit:80});
  assert.equal(calls.length,3);
  const events=[];
  api.subscribe(e=>events.push(e));
  assert.deepEqual(await api.toggleFavorite({linkId:'link_1'}),{favorite:true});
  assert.equal(calls[3].path,'/api/v1/link-library/links/link_1');
  assert.deepEqual(calls[3].options.body,{toggleFavorite:true});
  assert.equal(events[0].type,'favorite');
  assert.equal((await api.list({page:0,limit:80})).items[0].favorite,true);
  await api.moveToFolder({linkId:'link_1',folderId:undefined});
  assert.deepEqual(calls.at(-1).options.body.unset,['folderId']);
  await api.addUrl({url:'https://www.example.org/?utm_source=x'});
  assert.equal(calls.at(-1).options.body.url,'https://example.org/');
  assert.ok(calls.every(c => c.path !== '/api/v1/link-library'));
  delete globalThis.apiClient;
});

// Optional integration against a real test PostgreSQL. All DDL/data remain
// in a temporary schema; rollback on any outcome. Do not use production.
test('PostgreSQL: migration backfill and legacy trigger, isolation, pagination and accents',
  { skip: !process.env.TEST_DATABASE_URL }, async () => {
    const { default: pg } = await import('pg');
    const client = new pg.Client({connectionString:process.env.TEST_DATABASE_URL});
    await client.connect();
    try {
      await client.query('BEGIN');
      const schema = 'test_library_' + Date.now();
      await client.query('CREATE SCHEMA '+schema);
      await client.query('SET LOCAL search_path TO '+schema+', public');
      await client.query('CREATE TABLE app_users (id text PRIMARY KEY)');
      await client.query("INSERT INTO app_users VALUES ('a'),('b')");
      await client.query(await readFile(new URL('./migrations/024_link_library.sql',import.meta.url),'utf8'));
      const doc={folders:[{_id:'f',name:'Noticias'}], links:[
        {_id:'1',folderId:'f',customTitle:'Música',favorite:true,status:'reviewed',createdAt:1,hashtags:['Arte']},
        {_id:'2',folderId:'f',customTitle:'Noticias',status:'reviewed',createdAt:2},
        {_id:'3',status:'archived',createdAt:9}]};
      await client.query('INSERT INTO link_libraries(owner_id,revision,document) VALUES($1,1,$2),($3,1,$2)',['a',JSON.stringify(doc),'b']);
      await client.query(await readFile(new URL('./migrations/028_link_library_indexed.sql',import.meta.url),'utf8'));
      const run=async (owner,options) => {const q=libraryPageQuery(owner,options);return (await client.query(q.sql,q.values)).rows[0];};
      assert.equal((await run('a',{limit:1})).total,2);
      assert.equal((await run('a',{limit:1})).items[0]._id,'2');
      assert.equal((await run('a',{search:'musica'})).items[0]._id,'1');
      assert.equal((await run('a',{search:'arte'})).total,1);
      assert.equal((await run('a',{onlyFavorites:true})).total,1);
      assert.equal((await run('a',{page:20,limit:1})).total,2);
      assert.equal((await run('b',{})).total,2);
      await client.query("UPDATE link_libraries SET document=jsonb_set(document,'{links}','[]') WHERE owner_id='a'");
      assert.equal((await run('a',{})).total,0);
      assert.equal((await run('b',{})).total,2);
    } finally { await client.query('ROLLBACK').catch(()=>{}); await client.end(); }
});
