import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, TextInput, Pressable, ScrollView } from 'react-native';
import { queueIndex, filterQueue } from '../../services/playlistWindow';

const PAGE = 20;
export function useTrackBrowser(groups, headers, resetKey, activeIndex) {
  const [query, changeQuery] = useState('');
  const [disc, changeDisc] = useState('');
  const [page, changePage] = useState(0);
  const index = useMemo(()=>queueIndex(groups,headers),[groups,headers]);
  const discs = useMemo(()=>[...new Set(Object.values(headers || {}).filter(Boolean).map(h=>h.title))],[headers]);
  const matches = useMemo(()=>filterQueue(index,query,disc),[index,query,disc]);
  const last = Math.max(0,Math.ceil(matches.length/PAGE)-1);
  const current = Math.min(last,page);
  const rows = useMemo(()=>matches.slice(current*PAGE,(current+1)*PAGE).flatMap(e=>e.rows),[matches,current]);
  const reset = () => { changeQuery(''); changeDisc(''); changePage(0); };
  useEffect(reset,[resetKey]);
  useEffect(()=>{
    if (activeIndex == null || query || disc) return;
    const pos = groups.findIndex(g=>activeIndex>=g.start && activeIndex<g.start+g.tracks.length);
    if (pos>=0) changePage(Math.floor(pos/PAGE));
  },[activeIndex,groups,query,disc]);
  return {query,disc,discs,current,last,rows,matches,reset,
    search:value=>{changeQuery(value);changePage(0);},
    filter:value=>{changeDisc(value);changePage(0);},
    go:changePage};
}

export default function TrackBrowser({browser:b, dark=false, paginate=false}) {
  const ink=dark?'#f8fafc':'#172033', blue=dark?'#93c5fd':'#1d4ed8';
  const button=(label,press,disabled=false,selected=false)=>(
    <Pressable key={label} accessibilityRole="button" disabled={disabled} onPress={press}
      style={{minHeight:40,paddingHorizontal:9,justifyContent:'center',opacity:disabled?0.35:1,backgroundColor:selected?'#1d4ed8':'transparent'}}>
      <Text style={{color:selected?'white':blue,fontWeight:'600'}}>{label}</Text>
    </Pressable>);
  return <View style={{gap:3,marginBottom:6}}>
    <View style={{flexDirection:'row',alignItems:'center',gap:6}}>
      <TextInput value={b.query} onChangeText={b.search} placeholder="Buscar pista u obra"
        accessibilityLabel="Buscar pista u obra" placeholderTextColor={dark?'#a1a1aa':'#64748b'}
        style={{color:ink,flex:1,minWidth:0,borderWidth:1,borderColor:'#94a3b8',paddingHorizontal:9,minHeight:40}}/>
      <Text style={{color:ink}}>{b.matches.length}</Text>
      {!!(b.query || b.disc) && button('Limpiar',b.reset)}
    </View>
    {!!b.discs.length && <ScrollView horizontal keyboardShouldPersistTaps="handled" style={{flexGrow:0}}>
      {button('Todos',()=>b.filter(''),false,!b.disc)}
      {b.discs.map(cd=>button(cd,()=>b.filter(cd),false,b.disc===cd))}
    </ScrollView>}
    {paginate && b.last>0 && <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between'}}>
      {button('Anterior',()=>b.go(b.current-1),!b.current)}
      <Text style={{color:ink}}>{b.current+1} / {b.last+1}</Text>
      {button('Siguiente',()=>b.go(b.current+1),b.current===b.last)}
    </View>}
  </View>;
}
