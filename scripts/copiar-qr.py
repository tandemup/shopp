"""Ejecutar desde la raíz de Shopp. Sin --publicar solo consulta."""
import argparse, base64, json, re, subprocess
from pathlib import Path

APP = 'shopp-backend-eu'
URL = 'https://shopp-backend-eu-9ea672946be0.herokuapp.com/api/v1/public-music-cards/'
IDS = {'sporting':'e85b8136-9d10-4df7-8ef3-88641e23f518',
       'calles':'b50e62b4-6b20-4a26-9821-2dba748fa29a'}
ROOT = Path(__file__).resolve().parents[1] / 'shopp-node-postgres'

def run(cmd, sql, cwd=None):
    r = subprocess.run(cmd, input=sql, cwd=cwd, text=True, capture_output=True)
    if r.returncode:
        raise SystemExit('Falló '+cmd[0]+'. Revisa el acceso y el esquema. Comprueba el estado antes de repetir.')
    return r.stdout

def status(uid, payload):
    try:
        r = subprocess.run(['/usr/bin/curl','-q','--silent','--show-error',
                            '--proto','=https','--max-time','25','--write-out',
                            '\n%{http_code}',URL+uid], capture_output=True)
    except OSError:
        raise SystemExit('No se pudo ejecutar /usr/bin/curl.')
    if r.returncode:
        raise SystemExit('Consulta HTTPS sin verificar. '+r.stderr.decode(errors='replace').strip())
    body, _, code = r.stdout.rpartition(b'\n')
    try:
        card = json.loads(body)
    except (ValueError, UnicodeError):
        raise SystemExit('Heroku no respondió con JSON. HTTP '+code.decode())
    if code == b'200' and isinstance(card,dict) and card.get('id')==uid:
        return 'idéntica' if card == dict(payload,id=uid) else 'distinta'
    if code == b'404' and isinstance(card,dict) and isinstance(card.get('error'),dict):
        if card['error'].get('code')=='missing_card':
            return 'ausente'
    raise SystemExit('No se pudo confirmar la ficha. Revisa la ruta de Heroku. HTTP '+code.decode())

def encoded(data):
    return base64.b64encode(json.dumps(data,ensure_ascii=False).encode()).decode()

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('tarjeta',choices=IDS)
    parser.add_argument('--publicar', action='store_true')
    args = parser.parse_args()
    uid = IDS[args.tarjeta]
    sql = f"""SELECT json_build_object('email',u.email,'source_key',c.source_key,'payload',c.payload)
    FROM public_music_cards c JOIN app_users u ON u.id=c.owner_id
    WHERE c.id='{uid}' AND c.collection='playlist' AND u.status='active'
    AND u.email_verified_at IS NOT NULL;"""
    raw = run(['docker','compose','exec','-T','db','psql','-XAtq','-v','ON_ERROR_STOP=1','-U','shopp_app','-d','shopp'],sql,ROOT)
    if not raw.strip(): raise SystemExit('No hay ficha local con propietario activo y verificado.')
    row = json.loads(raw)
    p = row['payload']
    if not re.fullmatch('[a-f0-9]{64}',row['source_key']) or set(p)-{'title','author','tracks','coverUrl'} or not 1<=len(p['tracks'])<=20:
        raise SystemExit('Formato local inesperado.')
    if any(set(t)-{'videoId','playlistId','title','author','lyrics'} for t in p['tracks']):
        raise SystemExit('Hay campos inesperados en las pistas.')
    checked = run(['node','--input-type=module','-e',"""
import {publicCard} from './src/publicCardData.js';
import fs from 'node:fs';
const r = JSON.parse(fs.readFileSync(0,'utf8'));
console.log(JSON.stringify(publicCard({...r.payload,key:r.source_key}).payload));
"""],raw,ROOT/'server')
    if json.loads(checked)!=p: raise SystemExit('Los datos cambiarían al validar. Copia cancelada.')
    print(uid, p['title'], row['email'], len(p['tracks']), 'pistas,',sum(bool(t.get('lyrics')) for t in p['tracks']),'letras, carátula:',bool(p.get('coverUrl')))
    state = status(uid,p)
    print('Heroku:',state)
    if state!='ausente' or not args.publicar: return
    print('Se hará pública esta ficha, con sus letras e imagen. Solo continúa si tienes autorización.')
    if input('Escribe el correo del propietario para confirmar la publicación: ').strip()!=row['email']:
        raise SystemExit('Cancelado.')
    # Solo se interpola el UUID fijo y una cadena Base64, nunca texto SQL del usuario.
    statement = f"""\\set ON_ERROR_STOP on
BEGIN;
DO $copy$
DECLARE
 doc jsonb := convert_from(decode('{encoded(row)}','base64'),'UTF8')::jsonb;
 ownerid text;
BEGIN
 SELECT id INTO STRICT ownerid FROM app_users
 WHERE email=doc->>'email' AND status='active' AND email_verified_at IS NOT NULL
 AND (role='admin' OR permissions->'musicPlaylist'='true'::jsonb) FOR SHARE;
 PERFORM pg_advisory_xact_lock(hashtext(ownerid));
 INSERT INTO public_music_cards(id,owner_id,collection,source_key,payload)
 VALUES ('{uid}',ownerid,'playlist',doc->>'source_key',doc->'payload');
END;
$copy$;
COMMIT;
SELECT 'QR_COPIADO';
"""
    out = run(['heroku','pg:psql','--app',APP],statement)
    if 'QR_COPIADO' not in out or status(uid,p)!='idéntica':
        raise SystemExit('Copia sin verificar. Ejecuta sin --publicar antes de repetir.')
    print('Copia verificada. Se mantiene el QR original.')
if __name__=='__main__': main()
