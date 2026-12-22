import React, { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import Constants from 'expo-constants';
import { Ionicons } from '@expo/vector-icons';
import { useNodeAuth } from '@/src/context/NodeAuthContext';
import { apiClient } from '@/src/api/httpClient';
import { safeConfirm } from '@/src/components/ui/alert/safeAlert';
import { CURRENT_BUILD, fetchLatestVersion, reloadForUpdate } from '@/src/services/pwaUpdates';

const web = Platform.OS === 'web';
const deployed = web && CURRENT_BUILD !== 'development';
const date = value => value ? new Date(value).toLocaleString('es-ES', {dateStyle:'short',timeStyle:'short'}) : 'Sin datos';
function describe(id) {
  const match = /^(\d{4}-\d\d-\d\dT\d\d)-(\d\d)-(\d\d)-(\d{3})Z-(\w+)$/.exec(id);
  return match ? date(match[1]+':'+match[2]+':'+match[3]+'.'+match[4]+'Z')+' · '+match[5] : id;
}
function Action({ title, onPress, danger, disabled }) {
  return <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress}
    style={({pressed})=>[s.action, danger && {backgroundColor:'#fff1f2'}, (pressed || disabled) && {opacity:.55}]}>
    <Text style={{color:danger?'#b91c1c':'#1d4ed8',fontWeight:'700'}}>{title}</Text>
  </Pressable>;
}
export function VersionStatus({ compact }) {
  const [latest,setLatest] = useState(null);
  const [checking,setChecking] = useState(false);
  const controller = useRef(null);
  const changed = !!latest && latest !== CURRENT_BUILD;
  async function check() {
    controller.current?.abort();
    const request = new AbortController();
    controller.current = request;
    setChecking(true);
    const timer = setTimeout(()=>request.abort(), 9000);
    try {
      const result = await fetchLatestVersion(request.signal);
      if (controller.current === request) setLatest(result);
    } catch {
      if (controller.current === request) setLatest(null);
    } finally {
      clearTimeout(timer);
      if (controller.current === request) setChecking(false);
    }
  }
  useEffect(()=>{
    if (deployed) check();
    return ()=>{ controller.current?.abort(); controller.current=null; };
  },[]);
  const label = !web ? 'Aplicación nativa · la comprobación de Netlify solo se aplica a la web.'
    : !deployed ? 'Desarrollo local · sin comparación con Netlify'
    : checking ? 'Comprobando versión…' : !latest ? 'No se pudo comprobar la versión publicada.'
    : changed ? 'Actualización disponible · '+describe(latest) : 'Versión al día';
  return (
    <View style={{ flexShrink:1, minWidth:0, gap:3, alignItems:compact ? 'flex-start' : 'flex-end' }}>
      <Text style={[s.title,{fontSize:15}]}>Shopp · v{Constants.expoConfig?.version || require('../../../../app.json').expo.version}</Text>
      {deployed && <Text selectable style={[s.detail,{fontSize:13}]}>Compilación en uso · {describe(CURRENT_BUILD)}</Text>}
      <Text style={[s.detail, {fontSize:13, textAlign:compact?'left':'right', color:checking || !latest?'#475569':changed?'#92400e':'#166534'}]}>{label}</Text>
      {deployed && <View style={[s.actions,{justifyContent:compact?'flex-start':'flex-end'}]}>
        <Action title="Comprobar versión" disabled={checking} onPress={check}/>
        {changed && <Action title="Actualizar ahora" disabled={checking} onPress={() =>
          safeConfirm('¿Actualizar Shopp?', 'Se recargará la página. Guarda antes cualquier edición pendiente.',
            ()=>reloadForUpdate(),{confirmText:'Actualizar'})}/>}
      </View>}
    </View>
  );
}

export default function AccountStatus({ children, compact, cardStyle }) {
  const {runWithSession} = useNodeAuth();
  const [open,setOpen] = useState(false);
  const [rows,setRows] = useState(null);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  async function sessions(target) {
    setBusy(true);
    setError('');
    try {
      if (target) await runWithSession(accessToken=>apiClient.request('api/v1/auth/sessions/revoke',
        {method:'POST',accessToken,body:{target}}));
      const data = await runWithSession(accessToken=>apiClient.request('api/v1/auth/sessions',{accessToken}));
      setRows(data.sessions);
    } catch (e) { setRows(null); setError(e.message || 'No se pudieron consultar las sesiones.'); }
    finally { setBusy(false); }
  }
  useEffect(()=>{
    sessions();
  },[]);
  const revoke = target => safeConfirm(target === 'others' ? '¿Cerrar las demás sesiones?' : '¿Cerrar esta sesión remota?',
    'Se revocará el acceso al servidor. Las listas locales de los dispositivos se conservarán.',
    ()=>sessions(target), {confirmText:'Cerrar sesión',destructive:true});
  return (
    <View style={[cardStyle, {flexDirection:'column',alignItems:'stretch',gap:open ? 10 : 0}]}>
      <View style={{flexDirection:compact?'column':'row',alignItems:compact?'stretch':'center',gap:compact?0:12}}>
        <View style={{flexDirection:'row',alignItems:'center',gap:12,minWidth:0,flex:compact?undefined:1}}>
          {children}
        </View>
        <Pressable accessibilityRole="button" accessibilityState={{expanded:open}} onPress={()=>setOpen(!open)}
          style={{flexDirection:'row',alignItems:'center',minHeight:44,gap:10,justifyContent:'space-between'}}>
          <Text style={{fontWeight:'700',fontSize:15,color:'#1d4ed8'}}>Sesiones activas{rows ? ' · '+rows.length : ''}</Text>
          <Ionicons name={open?'chevron-up':'chevron-down'} size={20} color="#2563eb"/>
        </Pressable>
      </View>
      {open && <>
        <Text style={s.detail}>Sesiones vigentes de tu cuenta. La última actividad indica cuándo se contactó con el servidor, con precisión aproximada de un minuto.</Text>
        {!!error && <Text accessibilityRole="alert" style={{color:'#b91c1c'}}>{error}</Text>}
        {rows?.map(row=><View key={row.id} style={s.row}>
          <Text style={s.title}>{row.client_label || 'Dispositivo sin identificar'}</Text>
          {row.current_session && <Text style={{color:'#166534',fontWeight:'700'}}>Esta sesión</Text>}
          <Text style={s.detail}>Inicio · {date(row.created_at)}</Text>
          <Text style={s.detail}>Última actividad · {date(row.last_seen_at)}</Text>
          <Text style={s.detail}>Caduca · {date(row.expires_at)}</Text>
          {!row.current_session && <Action title="Cerrar sesión remota" danger disabled={busy} onPress={()=>revoke(row.id)}/>}
        </View>)}
        <View style={s.actions}>
          <Action title={busy?'Consultando…':'Actualizar lista'} disabled={busy} onPress={()=>sessions()}/>
          {rows?.some(r=>!r.current_session) && <Action title="Cerrar las demás sesiones" danger disabled={busy} onPress={()=>revoke('others')}/>}
        </View>
      </>}
    </View>
  );
}
const s = StyleSheet.create({
  title:{fontSize:17,fontWeight:'700',color:'#172033'},
  detail:{fontSize:14,lineHeight:20,color:'#475569'},
  actions:{flexDirection:'row',flexWrap:'wrap',gap:8},
  action:{alignSelf:'flex-start',backgroundColor:'#eff6ff',paddingHorizontal:12,minHeight:42,justifyContent:'center'},
  row:{borderTopColor:'#e2e8f0',borderTopWidth:1,paddingVertical:10,gap:5},
});
