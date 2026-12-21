export const QR_API = "https://shopp-backend-eu-9ea672946be0.herokuapp.com";

export async function productionRequest(path, {method="GET",accessToken,body}={}) {
  const controller = new AbortController();
  const timer = setTimeout(()=>controller.abort(), 45000);
  try {
    const response = await fetch(QR_API + "/" + path, {
      method, credentials:"omit", redirect:"error", cache:"no-store",
      signal:controller.signal,
      headers:{
        ...(body ? {"Content-Type":"application/json"} : {}),
        ...(accessToken ? {Authorization:"Bearer "+accessToken} : {})
      },
      body:body ? JSON.stringify(body) : undefined
    });
    if (response.status===204) return null;
    const data = await response.json().catch(()=>null);
    if (!response.ok || !data) {
      const error = new Error(data?.error?.message || "Respuesta inesperada de Heroku ("+response.status+").");
      error.status=response.status;
      error.details=data?.error?.details;
      throw error;
    }
    return data;
  } catch (error) {
    if (error.status) throw error;
    throw new Error("No se pudo confirmar la operación en Heroku. Comprueba la red, CORS_ORIGINS y Mis fichas publicadas antes de repetir.");
  } finally { clearTimeout(timer); }
}

export async function verifyPublicCards(ids,cards) {
  for (const [i,id] of ids.entries()) {
    try {
      const data = await productionRequest("api/v1/public-music-cards/"+id);
      const tracks = cards[i].tracks;
      if (data.id!==id || !Array.isArray(data.tracks) || data.tracks.length!==tracks.length ||
          (data.coverUrl || "")!==(cards[i].coverUrl || "") ||
          tracks.some((track,j)=> !data.tracks[j] ||
            (track.videoId || track.playlistId)!==(data.tracks[j].videoId || data.tracks[j].playlistId) ||
            (track.lyrics || "")!==(data.tracks[j].lyrics || ""))) throw new Error();
    } catch {
      throw new Error("Heroku aceptó la publicación, pero no se pudo verificar la ficha pública "+id+". Impresión bloqueada. Revisa Mis fichas publicadas.");
    }
  }
}
