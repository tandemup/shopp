import MonthlyBudget from "./MonthlyBudget";
import React, { useMemo, useState } from "react";
import { View, Text, Pressable, ScrollView, StyleSheet } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { analyze, currencyOf, draftItems } from "./shoppingAnalysis";

function Option({ label, active, onPress, disabled }) {
  return <Pressable accessibilityRole="button" accessibilityState={{selected: active, disabled}}
    disabled={disabled} onPress={onPress} style={[s.option, active && s.active, disabled && {opacity:0.5}]}>
    <Text style={{color:active ? "white" : "#1d4ed8", fontWeight:"700"}}>{label}</Text>
  </Pressable>;
}

export default function ShoppingAnalysisScreen({ accessToken, userId, navigation, lists, stores, subtotal, formatMoney, create, busy, error }) {
  const currencies = [...new Set(lists.map(currencyOf))];
  const [code, setCode] = useState("EUR");
  const currency = currencies.includes(code) ? code : currencies[0] || "EUR";
  const [months, setMonths] = useState(3);
  const [expanded, setExpanded] = useState(null);
  const [selected, setSelected] = useState([]);
  const [today, setToday] = useState(() => new Date().toDateString());
  React.useEffect(() => {
    const timer = setInterval(() => setToday(new Date().toDateString()), 60000);
    return () => clearInterval(timer);
  }, []);
  const storageKey = JSON.stringify(["shopp.monthlyBudget.v1",userId,currency]);
  const data = useMemo(() => analyze(lists, currency, months, new Date(), subtotal), [lists,currency,months,subtotal,today]);
  const money = cents => formatMoney(cents / 100, currency);
  const store = id => id ? stores.find(x => x.id === id)?.name || "Tienda " + id : "Sin tienda";
  const peak = Math.max(1,...data.bars.map(b => b.cents));
  const suggestions = data.products.filter(p => p.suggest).sort((a,b) => a.due-b.due);
  const chosen = suggestions.filter(p => selected.includes(p.key));
  const estimate = chosen.reduce((sum,p) => sum + (p.latest.price ? p.latest.cents : 0),0);
  return <ScrollView contentContainerStyle={s.page}>
    <View style={s.row}>
      <Pressable accessibilityRole="button" accessibilityLabel="Volver a las listas" onPress={() => navigation.goBack()} style={{padding:10}}>
        <Ionicons name="arrow-back" size={24} color="#172033"/>
      </Pressable>
      <Text style={[s.title,{flex:1,fontSize:23}]}>Análisis de compras</Text>
    </View>
    {currencies.length > 1 && <View style={s.row}>{currencies.map(c =>
      <Option key={c} label={c} active={currency===c} onPress={() => {setCode(c); setSelected([]); setExpanded(null);}}/>
    )}</View>}
    {!!userId && <MonthlyBudget accessToken={accessToken} key={storageKey} storageKey={storageKey} styles={s} Button={Option}
      spent={data.bars[months-1].cents} money={money} currency={currency} estimate={estimate} date={new Date()}/>}
    <View style={s.card}>
      <Text style={s.title}>Gasto registrado</Text>
      <View style={s.row}>{[1,3,6,12].map(m =>
        <Option key={m} label={m===1 ? "Este mes" : m+" meses"} active={m===months} onPress={() => setMonths(m)}/>
      )}</View>
      <Text style={s.amount}>{money(data.total)}</Text>
      <Text style={s.meta}>{data.count} compras · Media por compra {data.count ? money(data.total/data.count) : "—"}</Text>
      {data.bars.map(b => <View key={+b.date} style={s.row}>
        <Text style={[s.meta,{width:64}]}>{b.date.toLocaleDateString("es-ES",{month:"short",year:"2-digit"})}</Text>
        <View style={s.track}><View style={{height:9,backgroundColor:"#2563eb",width:Math.max(0,b.cents/peak*100)+"%"}}/></View>
        <Text style={s.bold}>{money(b.cents)}</Text>
      </View>)}
      {[...data.stores].sort((a,b)=>b[1]-a[1]).map(([id,value]) =>
        <View key={String(id)} style={s.line}><Text style={{flex:1}}>{store(id)}</Text><Text style={s.bold}>{money(value)}</Text></View>)}
      <Text style={s.meta}>Se cuentan los productos marcados según la fecha de archivo. El periodo incluye el mes en curso.</Text>
      {!data.count && <Text style={s.bold}>Sin compras en este periodo. Archiva una lista con productos marcados para registrar el gasto.</Text>}
      {!!data.missing && <Text style={s.meta}>Productos con importe cero o sin precio en el periodo: {data.missing}</Text>}
      {!!data.undated && <Text style={s.meta}>Listas excluidas por falta de fecha de archivo: {data.undated}</Text>}
    </View>
    <View style={s.card}>
      <Text style={s.title}>Próxima compra</Text>
      <Text style={s.meta}>Revisa qué podrías necesitar hoy o en los próximos 7 días. La estimación usa la mediana de días entre compras de todo el historial. Se necesitan tres días de compra distintos. Se excluyen productos en listas activas.</Text>
      {!suggestions.length && <Text style={s.bold}>Aún no hay reposiciones previstas.</Text>}
      {suggestions.map(({key,latest,interval,due,unit}) =>
        <Pressable key={key} accessibilityRole="checkbox" accessibilityState={{checked:selected.includes(key)}} style={s.line}
          onPress={() => setSelected(old => old.includes(key) ? old.filter(k=>k!==key) : [...old,key])}>
          <Ionicons name={selected.includes(key) ? "checkbox" : "square-outline"} size={24} color="#2563eb"/>
          <View style={{flex:1}}><Text style={s.bold}>{latest.item.name}</Text>
            <Text style={s.meta}>{due<=0 ? "Revisar hoy" : "En "+due+(due===1 ? " día" : " días")} · Cada {interval} días · {latest.qty} {unit}</Text>
          </View><Text style={s.bold}>{latest.price ? money(latest.cents) : "Sin precio"}</Text>
        </Pressable>)}
      {!!suggestions.length && <>
        <Text style={s.bold}>Estimación con los últimos precios · {money(estimate)}</Text>
        {chosen.some(p=>!p.latest.price) && <Text style={s.meta}>Los productos sin precio se añaden con valor cero.</Text>}
        <Option active disabled={busy || !chosen.length} label={busy ? "Guardando…" : "Crear lista sugerida ("+chosen.length+")"}
          onPress={() => create({name:"Reposición · "+new Date().toLocaleDateString("es-ES"), currency, items:draftItems(chosen)},navigation)}/>
      </>}
      {!!error && <Text style={{color:"#b91c1c"}}>{error}</Text>}
    </View>
    <View style={s.card}>
      <Text style={s.title}>Precios por producto</Text>
      <Text style={s.meta}>Último precio por unidad. Pulsa un producto para comparar fechas y tiendas de todo el historial.</Text>
      {!data.products.length && <Text style={s.bold}>Sin historial de precios.</Text>}
      {data.products.map(({key,history,latest,unit}) => <View key={key}>
        <Pressable style={s.line} accessibilityRole="button" accessibilityState={{expanded:expanded===key}} onPress={()=>setExpanded(expanded===key ? null : key)}>
          <Text style={[s.bold,{flex:1}]}>{latest.item.name}</Text>
          <Text style={s.bold}>{latest.price ? formatMoney(latest.price,currency)+"/"+unit : "Sin precio"}</Text>
          <Ionicons name={expanded===key ? "chevron-up" : "chevron-down"} size={18} color="#64748b"/>
        </Pressable>
        {expanded===key && history.map((h,i)=><View key={i} style={s.row}>
          <Text style={[s.meta,{flex:1}]}>{h.date.toLocaleDateString("es-ES")} · {store(h.store)}</Text>
          <Text style={s.meta}>{h.price ? formatMoney(h.price,currency)+"/"+unit : "—"}</Text>
        </View>)}
      </View>)}
    </View>
  </ScrollView>;
}

const s=StyleSheet.create({
  page:{width:"100%",maxWidth:880,alignSelf:"center",padding:14,gap:14,paddingBottom:40},
  card:{padding:16,backgroundColor:"white",borderWidth:1,borderColor:"#dbe5f3",gap:12},
  title:{fontSize:19,fontWeight:"800",color:"#172033"},
  amount:{fontSize:32,fontWeight:"800",color:"#1d4ed8"},
  bold:{fontSize:15,fontWeight:"700",color:"#172033"},
  meta:{color:"#526277",fontSize:13,lineHeight:19},
  row:{flexDirection:"row",alignItems:"center",flexWrap:"wrap",gap:8},
  line:{flexDirection:"row",alignItems:"center",gap:8,paddingVertical:12,borderTopWidth:1,borderColor:"#e2e8f0"},
  option:{backgroundColor:"#eff4ff",minHeight:44,justifyContent:"center",alignItems:"center",paddingHorizontal:10},
  active:{backgroundColor:"#2563eb"},
  track:{flex:1,backgroundColor:"#eef2fa"},
});
