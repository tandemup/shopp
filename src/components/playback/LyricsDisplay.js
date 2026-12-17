import React, { useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, Text, View, StyleSheet } from 'react-native';
import { DEFAULT_SETTINGS, loadLyricsSettings, saveLyricsSettings } from '../../storage/lyricsSettings';

const palette = ['#FACC15','#FFFFFF','#F9A8D4','#93C5FD','#86EFAC','#FDBA74'];
function Button({label, action, selected, disabled, color}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label}
    accessibilityState={{selected: !!selected, disabled: !!disabled}} disabled={disabled}
    onPress={action} style={[s.button, selected && s.selected, disabled && {opacity:0.5}]}>
    {color ? <View style={{width:22,height:22,backgroundColor:color}}/> :
      <Text style={{color:'#fff',fontWeight:'600'}}>{label}</Text>}
  </Pressable>;
}

function Lines({prefs, original, translation, bilingual}) {
  const order = prefs.translationFirst ? ['translation','original'] : ['original','translation'];
  return <View style={{flex:1,minWidth:0,justifyContent:'center',gap:3}}>
    {order.map(key => {
      const mode = prefs.displayMode === 'translation' && !bilingual ? 'original' : prefs.displayMode;
      if (mode !== 'both' && mode !== key) return null;
      const text = key === 'original' ? original : translation;
      const {color,fontSize,bold,italic} = prefs[key];
      return text ? <Text key={key} style={{textAlign:'center',color,fontSize,
        fontWeight:bold?'700':'400',fontStyle:italic?'italic':'normal'}}>{text}</Text> : null;
    })}
  </View>;
}

export default function LyricsDisplay({original, translation='', bilingual=false, showSettings=true, renderLauncher, containerStyle}) {
  const [prefs,setPrefs] = useState(DEFAULT_SETTINGS);
  const [draft,setDraft] = useState(null);
  const [error,setError] = useState('');
  const [saving,setSaving] = useState(false);
  const [ready,setReady] = useState(false);
  useEffect(()=>{
    let live=true;
    loadLyricsSettings().then(value=>{if(live)setPrefs(value);})
      .catch(()=>{if(live)setError('No se pudieron leer las preferencias.');})
      .finally(()=>{if(live)setReady(true);});
    return ()=>{live=false;};
  },[]);
  async function save(){
    setSaving(true);
    try { await saveLyricsSettings(draft); setPrefs(draft); setError(''); setDraft(null); }
    catch { setError('No se pudieron guardar los cambios en este dispositivo.'); }
    finally { setSaving(false); }
  }
  const cancel=()=>{if(!saving)setDraft(null);};
  if (!renderLauncher && !showSettings && prefs.displayMode === "hidden") return null;
  const data={original,translation,bilingual};
  return <>
    {renderLauncher ? renderLauncher(() => setDraft(prefs), ready) : (
    <View style={[s.strip,containerStyle]}>
    <Lines {...data} prefs={prefs}/>
    {showSettings && <Button label="Aa" disabled={!ready} action={()=>setDraft(prefs)}/>}
    </View>)}
    {draft && <Modal transparent animationType="fade" visible onRequestClose={cancel}>
      <View style={s.shade}><View style={s.panel}>
        <Text style={[s.title,{fontSize:20}]}>Estilo de las letras</Text>
        <ScrollView style={{flexShrink:1}} contentContainerStyle={{gap:12,paddingVertical:8}}>
          <View style={s.strip}><Lines prefs={draft} bilingual={bilingual}
            original={original || 'The stars shine tonight'}
            translation={bilingual ? translation || 'Esta noche brillan las estrellas' : ''}/></View>
          <View style={s.row}>
            {Object.entries({original:'Original',translation:'Traducción',both:'Ambas',hidden:'Ocultar'}).map(([id,label])=>
              <Button key={id} label={label} selected={draft.displayMode===id}
                action={()=>setDraft({...draft,displayMode:id})}/>)}
          </View>
          {!bilingual && <Text style={{color:'#d4d4d8'}}>Esta pista solo tiene la letra original. El formato de traducción se usará en las pistas bilingües.</Text>}
          {['original','translation'].map(key=>{
            const item=draft[key];
            const patch=change=>setDraft({...draft,[key]:{...item,...change}});
            return <View key={key} style={{gap:8}}>
              <Text style={s.title}>{key==='original'?'Original':'Traducción'} · {item.fontSize} px</Text>
              <View style={s.row}>
                <Button label="A−" disabled={item.fontSize<=10} action={()=>patch({fontSize:item.fontSize-1})}/>
                <Button label="A+" disabled={item.fontSize>=36} action={()=>patch({fontSize:item.fontSize+1})}/>
                <Button label="Negrita" selected={item.bold} action={()=>patch({bold:!item.bold})}/>
                <Button label="Cursiva" selected={item.italic} action={()=>patch({italic:!item.italic})}/>
              </View>
              <View style={s.row}>{palette.map(color=><Button key={color} label={'Color '+color}
                color={color} selected={item.color===color} action={()=>patch({color})}/>)}</View>
            </View>;
          })}
          <View style={s.row}>
            <Button label="Traducción arriba" selected={draft.translationFirst}
              action={()=>setDraft({...draft,translationFirst:!draft.translationFirst})}/>
            <Button label="Restablecer" action={()=>setDraft(DEFAULT_SETTINGS)}/>
          </View>
        </ScrollView>
        {!!error && <Text style={{color:'#fca5a5'}}>{error}</Text>}
        <View style={[s.row,{justifyContent:'flex-end'}]}>
          <Button label="Cancelar" disabled={saving} action={cancel}/>
          <Button label="Guardar" selected disabled={saving} action={save}/>
        </View>
      </View></View>
    </Modal>}
  </>;
}
const s=StyleSheet.create({
  strip:{width:'100%',backgroundColor:'#17171b',padding:6,flexDirection:'row',alignItems:'center',gap:6},
  row:{flexDirection:'row',flexWrap:'wrap',gap:6},
  button:{minWidth:40,minHeight:42,paddingHorizontal:8,borderWidth:1,borderColor:'#52525b',justifyContent:'center',alignItems:'center'},
  selected:{backgroundColor:'#8c144e',borderColor:'#f9a8d4'},
  shade:{flex:1,backgroundColor:'#000a',justifyContent:'center',alignItems:'center',padding:14},
  panel:{maxWidth:500,width:'100%',maxHeight:'90%',backgroundColor:'#222228',padding:14,gap:10},
  title:{fontSize:16,fontWeight:'700',color:'#fff'}
});
