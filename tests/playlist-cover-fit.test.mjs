import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source = fs.readFileSync(new URL('../src/components/chat/CustomYouTubePlaylistCard.js', import.meta.url), 'utf8');
const code = source.slice(source.indexOf('const COVER_FIT_MODES'),source.indexOf('function splitAuthorAndSingle'));
const { getCoverFitSettings, coverFitPreferenceKey, normalizeCoverFit } = vm.runInNewContext(code + '\n({getCoverFitSettings,coverFitPreferenceKey,normalizeCoverFit})');
test('Modo original y modo desconocido conservan el ajuste existente',()=>{
  assert.equal(getCoverFitSettings('original','contain',128).resizeMode,'contain');
  assert.equal(getCoverFitSettings('original','cover',128).resizeMode,'cover');
  assert.equal(normalizeCoverFit('invalid'),'original');
});
test('Rellenar recorta sin deformar y no cambia el recuadro',()=>{
  const result=getCoverFitSettings('fill','contain',128);
  assert.equal(result.resizeMode,'cover');
  assert.equal(result.layout,null);
});
test('Carátula cuadrada mantiene proporción en pantallas grandes y compactas',()=>{
  for (const n of [128,90,80]) {
    const result=getCoverFitSettings('square','contain',n);
    assert.equal(result.resizeMode,'cover');
    assert.equal(result.layout.width,n);
    assert.equal(result.layout.height,n);
  }
});
test('La preferencia se separa por playlist y cuenta y es local',()=>{
  assert.equal(coverFitPreferenceKey({}),null);
  assert.notEqual(coverFitPreferenceKey({id:'1',localOwnerId:'a'}),coverFitPreferenceKey({id:'2',localOwnerId:'a'}));
  assert.notEqual(coverFitPreferenceKey({id:'1',localOwnerId:'a'}),coverFitPreferenceKey({id:'1',localOwnerId:'b'}));
  assert.match(source,/AsyncStorage\.getItem\(fitKey\)/);
  assert.match(source,/AsyncStorage\.setItem\(fitKey, value\)/);
  assert.match(source,/Ajustar carátula/);
  assert.match(source,/resizeMode=\{fitSettings.resizeMode\}/);
});
