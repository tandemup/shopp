import React, { useEffect, useState } from "react";
import { Text, TextInput, View } from "react-native";
import { syncBudget } from "./budgetSync";
import { AppState } from "react-native";
import { budgetSummary, parseBudget } from "./shoppingAnalysis";

export default function MonthlyBudget({ accessToken, storageKey, spent, money, currency, estimate, date, styles: s, Button }) {
  const [limit, setLimit] = useState(null);
  const [editing, setEditing] = useState(false);
  const [input, setInput] = useState("");
  const [pending, setPending] = useState(true);
  const [message, setMessage] = useState("");

  const [version, setVersion] = useState(0);
  const [conflict, setConflict] = useState(null);
  const [notice, setNotice] = useState("");
  const running = React.useRef(false);

  const refresh = React.useCallback(async (change) => {
    if (running.current) return;
    running.current = true;
    setPending(true);
    setMessage("");
    setNotice("Sincronizando…");
    try {
      const result = await syncBudget({
        storageKey, accessToken, currency, change,
        display: record => {
          setLimit(record.cents);
          setVersion(record.version);
          if (change) setEditing(false);
          if (record.dirty) setNotice("Guardado en este dispositivo. Sincronizando…");
        },
      });
      setConflict(result.conflict || null);
      if (result.conflict) setNotice("");
      else if (result.offline) {
        setNotice("Sin sincronizar. Solo se muestran los datos locales disponibles.");
        if (result.status === 401) setMessage("Vuelve a iniciar sesión para sincronizar.");
      } else setNotice("Sincronizado con tu cuenta.");
    } catch {
      setNotice("");
      setMessage("No se pudo acceder al almacenamiento local. Vuelve a intentarlo.");
    } finally {
      running.current = false;
      setPending(false);
    }
  }, [accessToken, storageKey, currency]);

  useEffect(() => {
    if (editing || conflict) return;
    const retry = () => { if (AppState.currentState !== "background") refresh(); };
    retry();
    const subscription = AppState.addEventListener("change", state => { if (state === "active") retry(); });
    globalThis.addEventListener?.("online", retry);
    const timer = setInterval(retry, 60000);
    return () => {
      clearInterval(timer);
      subscription.remove();
      globalThis.removeEventListener?.("online", retry);
    };
  }, [refresh, editing, conflict]);

  function save(remove = false) {
    const cents = remove ? null : parseBudget(input);
    if (!remove && !cents) {
      setMessage("Introduce un importe positivo, por ejemplo 350,50.");
      return;
    }
    refresh({ cents, version });
  }

  const describe = cents => cents == null ? "sin límite" : money(cents);
  const info = limit ? budgetSummary(limit, spent, date) : null;
  const color = info?.percent >= 100 ? "#b91c1c" : info?.percent >= 80 ? "#92400e" : "#166534";
  return <View style={s.card}>
    <Text style={s.title}>Presupuesto mensual</Text>
    <Text style={s.meta}>{date.toLocaleDateString("es-ES", { month:"long", year:"numeric" })} · Gasto registrado {money(spent)}</Text>
    {info && <>
      <Text style={[s.bold,{color}]}>{info.balance < 0 ? "Exceso" : "Disponible"} · {money(Math.abs(info.balance))}</Text>
      <View style={[s.track,{flex:0,height:9}]}>
        <View style={{height:9,backgroundColor:color,width:Math.max(0,Math.min(100,info.percent))+"%"}}/>
      </View>
      <Text style={[s.meta,{color}]}>{info.percent}% de {money(limit)}{info.balance <= 0 ? " · Límite alcanzado" : info.percent >= 80 ? " · Cerca del límite" : ""}</Text>
      {info.forecast !== null && spent > 0 && <Text style={s.meta}>A este ritmo, el gasto a fin de mes sería de {money(info.forecast)} según la media diaria.</Text>}
      {estimate > 0 && <Text style={s.bold}>Saldo estimado tras la compra seleccionada · {money(info.balance-estimate)}</Text>}
    </>}
    {conflict ? <>
      <Text style={s.bold}>El presupuesto ha cambiado en otro dispositivo. ¿Cuál quieres conservar?</Text>
      <Button disabled={pending} label={"Este dispositivo · " + describe(limit)}
        onPress={() => refresh({ cents:limit, version:conflict.version })}/>
      <Button disabled={pending} label={"Cuenta · " + describe(conflict.cents)}
        onPress={() => refresh({ cents:conflict.cents, version:conflict.version })}/>
    </> : editing ? <>
      <TextInput accessibilityLabel={"Presupuesto mensual en "+currency} keyboardType="decimal-pad"
        editable={!pending} value={input} onChangeText={setInput} placeholder={"Importe en "+currency}
        style={{borderWidth:1,borderColor:"#94a3b8",padding:12,color:"#172033",fontSize:16,borderRadius:0}}/>
      <View style={s.row}>
        <Button active disabled={pending} label="Guardar" onPress={()=>save()}/>
        <Button disabled={pending} label="Cancelar" onPress={()=>{setEditing(false);setMessage("");}}/>
        {!!limit && <Button disabled={pending} label="Quitar límite" onPress={()=>save(true)}/>}
      </View>
    </> : <Button label={limit ? "Editar presupuesto" : "Fijar presupuesto"} disabled={pending} onPress={()=>{
      setInput(limit ? (limit/100).toFixed(2).replace(".",",") : "");
      setEditing(true);
      setMessage("");
    }}/>}
    {!!message && <Text style={{color:"#b91c1c"}}>{message}</Text>}
    {!!notice && <Text style={s.meta}>{notice}</Text>}
    {!editing && !conflict && <Button disabled={pending} label="Sincronizar ahora" onPress={() => refresh()}/>}
    <Text style={s.meta}>El límite se repite cada mes para tu cuenta y moneda.</Text>
  </View>;
}
