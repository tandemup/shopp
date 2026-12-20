import React, {useEffect, useState} from 'react';
import {musicRoute} from '../../services/musicQr';

export default function MusicScanner({close}) {
  const [message,setMessage] = useState('Enfoca el código QR de la tarjeta.');
  const [link,setLink] = useState('');
  function open(value) {
    const url = musicRoute(value, window.location.origin);
    if (!url) return setMessage('Usa un enlace de una tarjeta Shopp o de YouTube.');
    window.location.assign(url);
  }
  useEffect(() => {
    let disposed = false, reader, done = false;
    async function start() {
      try {
        const {Html5Qrcode, Html5QrcodeSupportedFormats} = await import('html5-qrcode');
        if (disposed) return;
        reader = new Html5Qrcode('music-camera', {formatsToSupport:[Html5QrcodeSupportedFormats.QR_CODE],verbose:false});
        await reader.start({facingMode:'environment'}, {fps:8}, value => {
          if (disposed || done) return;
          if (musicRoute(value, window.location.origin)) done = true;
          open(value);
        });
      } catch {
        if (!disposed) setMessage('No se pudo iniciar la cámara. Comprueba los permisos o pega el enlace.');
      }
    }
    const ready = start();
    return () => {
      disposed = true;
      ready.then(async () => {
        if (reader?.isScanning) await reader.stop();
        reader?.clear();
      }).catch(() => {});
    };
  }, []);
  const button = {padding:12,border:0,color:'white',background:'#1d4ed8',cursor:'pointer'};
  return <section role="dialog" aria-label="Escanear tarjeta musical" style={{background:'white',padding:18,width:'90%',maxWidth:420,maxHeight:'90vh',overflow:'auto',fontFamily:'system-ui'}}>
    <button style={{...button,float:'right',background:'#334155'}} onClick={close}>Cerrar</button>
    <h3>Tarjeta musical</h3>
    <p role="status">{message}</p>
    <div id="music-camera" style={{maxHeight:'45vh',overflow:'hidden'}} />
    <form style={{display:'flex',marginTop:16}} onSubmit={e=>{e.preventDefault();open(link);}}>
      <input aria-label="Enlace musical" placeholder="Pega el enlace" value={link} onChange={e=>setLink(e.target.value)} style={{flex:1,minWidth:0,fontSize:16,padding:8}}/>
      <button style={button}>Abrir en Shopp</button>
    </form>
  </section>;
}
