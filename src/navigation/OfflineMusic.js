import React, { useEffect, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { digestStringAsync, CryptoDigestAlgorithm } from 'expo-crypto';
import { API_BASE_URL } from '@/src/api/config';
import { storage } from '@/src/storage/storage';
import { list } from '@/src/storage/playlists/playlistRepository';

const key = 'shopp:local-music-access:v1:' + API_BASE_URL;
const fingerprint = token => digestStringAsync(CryptoDigestAlgorithm.SHA256, token);
export async function rememberMusic(token, expiresAt, owner, types) {
  await storage.setJSON(key, { fingerprint: await fingerprint(token), expiresAt, owner, types });
}

export function OfflineMusic({ token, onRetry }) {
  const [grant, setGrant] = useState(null);
  const [type, setType] = useState('');
  const [rows, setRows] = useState([]);
  const [error, setError] = useState('');
  const [selected, select] = useState(null);
  useEffect(() => {
    let active = true;
    let timer;
    (async () => {
      const cached = await storage.getJSON(key);
      if (!token || !cached?.owner || cached.fingerprint !== await fingerprint(token)) return;
      const check = () => {
        if (active) setGrant(Date.now() < cached.expiresAt ? cached : null);
      };
      if (active) { check(); timer = setInterval(check, 1000); }
    })().catch(() => {});
    return () => { active = false; clearInterval(timer); };
  }, [token]);
  useEffect(() => {
    if (!grant || !type) return;
    let active = true;
    setError('');
    list(type).then(items => {
      if (active) setRows(items.filter(p => !p.localOwnerId || p.localOwnerId === grant.owner));
    }).catch(() => { if (active) setError('No se pudieron leer las listas locales.'); });
    return () => { active = false; };
  }, [type, grant]);
  const button = (label, action, id = label) => (
    <Pressable key={id} accessibilityRole="button" onPress={action}
      style={{padding:14, backgroundColor:'#eff6ff', marginBottom:8}}>
      <Text style={{color:'#1d4ed8', fontWeight:'600'}}>{label}</Text>
    </Pressable>
  );
  return <SafeAreaView style={{flex:1, backgroundColor:'white'}}>
    <ScrollView contentContainerStyle={{padding:20, width:'100%', maxWidth:680, alignSelf:'center'}}>
      <Text style={{fontWeight:'700', fontSize:22}}>Música sin conexión</Text>
      <Text style={{marginVertical:14}}>Consulta local de listas y pistas. Para editar, compartir o sincronizar, vuelve a conectar.</Text>
      {!!grant && !type && grant.types.map(t => button(t === 'classical' ? 'Música clásica' : 'Música', () => setType(t)))}
      {!!grant && !!type && <>
        {button('Volver', () => { if (selected) select(null); else { setRows([]); setType(''); } })}
        {selected ? <>
          <Text style={{fontWeight:'700'}}>{selected.title}</Text>
          {selected.tracks.map((track,i) => <Text style={{paddingVertical:8}} key={i}>{i+1}. {track.title || track.url}</Text>)}
        </> : rows.map(row => button(row.title, () => select(row), row.id))}
        <Text>{error || (!rows.length ? 'Sin listas disponibles en este dispositivo.' : '')}</Text>
      </>}
      {button('Reintentar conexión', onRetry)}
    </ScrollView>
  </SafeAreaView>;
}
