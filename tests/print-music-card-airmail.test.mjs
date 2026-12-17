import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source = fs.readFileSync(new URL('../src/screens/playlist/PrintMusicCardScreen.js', import.meta.url), 'utf8');
const code = source.slice(source.indexOf('const DEFAULT_BACK_OFFSET_X_MM'), source.indexOf('export default function PrintMusicCardScreen'));
const { buildPrintHtml, paths, yellowPaths } = vm.runInNewContext(code + '\n({buildPrintHtml, paths: AIRMAIL_BORDER_PATHS, yellowPaths: YELLOW_BLACK_BORDER_PATHS})', {
  esc: x => String(x ?? ''), qrUrl: x => 'data:image/png;base64,',
});
const common = {
  title: 'Prueba', author: 'Autor', cards: [{title: 'Canción', url: 'https://example.com'}],
  copies: 10, doubleSided:true, duplexFlip:'long', backOffsetX:0, backOffsetY:2.5,
  contactEmail:'info@ramshopp.com', landingUrl:'https://ramworks.netlify.app',
};
test('La geometría incluye blanco, rojo y azul y no invade el centro', () => {
  assert.equal(paths.length, 3);
  assert.match(paths[0].d, /M2.5 2.5H87.5V53.5H2.5Z/);
  for (const path of [...paths.slice(1), ...yellowPaths.slice(1)]) {
    for (const poly of path.d.split('Z').filter(x => x.trim())) {
      const vertices = [...poly.matchAll(/[ML]([\d.]+) ([\d.]+)/g)].map(m=>[+m[1],+m[2]]);
      assert.ok(vertices.length >= 3);
      assert.ok(vertices.every(([x,y])=>x>=0 && x<=90 && y>=0 && y<=56));
      assert.ok([([x,y])=>x<=2.5,([x,y])=>x>=87.5,([x,y])=>y<=2.5,([x,y])=>y>=53.5].some(f=>vertices.every(f)));
    }
  }
});
test('A4: 10 marcos en los 10 anversos; ninguno en reversos', () => {
  const html = buildPrintHtml({...common, format:'a4'});
  const [front, back] = html.split('<div class="sheet back-sheet">');
  assert.equal((front.match(/class="airmail-border"/g)||[]).length,10);
  assert.equal((back.match(/class="airmail-border"/g)||[]).length,0);
  assert.match(html,/grid-template-columns:90mm 90mm;grid-template-rows:repeat\(5,56mm\)/);
  assert.match(html,/top:calc\(8.5mm \+ 2.5mm\)/);
});
test('Tarjeta individual y posiciones vacías', () => {
  const single = buildPrintHtml({...common, format:'card'});
  assert.equal((single.match(/class="airmail-border"/g)||[]).length,1);
  assert.match(single,/@page\{size:90mm 56mm/);
  const partial = buildPrintHtml({...common, format:'a4', copies:3});
  assert.equal((partial.match(/class="airmail-border"/g)||[]).length,3);
  assert.match(source,/source=\{FRONT_BORDER_PREVIEWS\[frontBorderId\]/);
});

test('Amarillo y negro por defecto; el clásico sigue disponible', () => {
  assert.equal(yellowPaths.length, 2);
  assert.equal(yellowPaths[0].d, paths[0].d);
  assert.equal(yellowPaths[0].fill, '#facc15');
  assert.equal(yellowPaths[1].fill, '#171717');
  const current = buildPrintHtml({...common, format:'card'});
  const classic = buildPrintHtml({...common, format:'card', frontBorderId:'classic'});
  assert.match(current, /fill="#facc15"/);
  assert.match(current, /fill="#171717"/);
  assert.match(classic, /fill="#c73848"/);
  assert.match(classic, /fill="#24599b"/);
  assert.doesNotMatch(classic, /fill="#facc15"/);
  const reverse = html => html.split('<div class="sheet back-sheet">')[1];
  assert.equal(reverse(current), reverse(classic));
});

test('Sin borde: desaparece el marco de los diez anversos', () => {
  const result = buildPrintHtml({...common, format:'a4', frontBorderId:'none'});
  const normal = buildPrintHtml({...common, format:'a4'});
  assert.equal((result.match(/class="airmail-border"/g)||[]).length,0);
  assert.equal((result.match(/class="card front"/g)||[]).length,10);
  assert.equal((result.match(/class="card back"/g)||[]).length,10);
  assert.equal(result.split('<div class="sheet back-sheet">')[1], normal.split('<div class="sheet back-sheet">')[1]);
  assert.match(source,/id: "none", label: "Sin borde"/);
  assert.match(source,/FRONT_BORDER_OPTIONS.some\(\(option\) => option.id === o.frontBorderId\)/);
  assert.ok(source.indexOf('Borde del anverso') < source.indexOf('Vista previa de las tarjetas'));
});

test('La vista previa utiliza PNG locales y no monta react-native-svg', () => {
  assert.doesNotMatch(source,/import[^\n]*react-native-svg/);
  assert.doesNotMatch(source,/<Svg\b/);
  assert.match(source,/frontBorderId !== "none" \? \(/);
  for (const name of ['classic','warning']) {
    const png=fs.readFileSync(new URL('../assets/images/music-card-border-'+name+'.png',import.meta.url));
    assert.equal(png.readUInt32BE(16),900);
    assert.equal(png.readUInt32BE(20),560);
    assert.equal(png[25],6); // RGBA con canal alfa
  }
  assert.match(buildPrintHtml({...common,format:'card'}),/<svg class="airmail-border"/);
});
