import React from 'react';
import { View, Image } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { isPlaylistArtwork } from '@/src/services/playlistArtwork';
import { parseYouTubeUrl } from '@/src/services/urlSafety';

export const modes = { first:'Automática', custom:'Personalizada', mosaic:'Mosaico', none:'Sin carátula' };
export const picture = item => [item?.artworkUrl,item?.coverImage,item?.imageUrl].find(isPlaylistArtwork) || '';
export function coverMode(item) {
  return Object.keys(modes).includes(item.coverMode) ? item.coverMode : picture(item) ? 'custom' : 'first';
}
function tile(track) {
  const uri = picture(track);
  if (uri) return uri;
  const id = track?.videoId || (track?.url && parseYouTubeUrl(track.url).videoId);
  return id && /^[\w-]{11}$/.test(id) ? 'https://i.ytimg.com/vi/'+id+'/mqdefault.jpg' : '';
}
export default function PlaylistCover({item, size=80}) {
  const mode = coverMode(item);
  if (mode === 'none') return null;
  const images = mode === 'custom' ? [picture(item)] :
    Array.from({length:mode === 'mosaic' ? 4 : 1}, (_,i)=>tile(item.tracks?.[i]));
  const side = images.length === 4 ? size/2 : size;
  return <View style={{width:size,height:size,flexShrink:0,flexDirection:'row',flexWrap:'wrap',alignSelf:'center'}}>
    {images.map((uri,i)=><View key={i} style={{width:side,height:side,backgroundColor:i===1||i===2?'#e1eaf5':'#edf3fa',alignItems:'center',justifyContent:'center'}}>
      {uri ? <Image source={{uri}} resizeMode="cover" style={{width:side,height:side}}/> :
        <Ionicons name="musical-note" size={side*0.4} color="#7791ad"/>}
    </View>)}
  </View>;
}
