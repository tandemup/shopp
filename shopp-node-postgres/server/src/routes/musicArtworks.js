import { Router, json } from 'express';
import { createHash, randomUUID } from 'node:crypto';
import { pool } from '../db.js';
import { requireAuth } from '../middleware/auth.js';

function dimensions(b, type) {
  if (b.length < 30) return;
  if (type === 'png' && b.subarray(0,16).toString('hex') === '89504e470d0a1a0a0000000d49484452'
      && b.subarray(-12).toString('hex') === '0000000049454e44ae426082')
    return [b.readUInt32BE(16), b.readUInt32BE(20)];
  if (type === 'webp' && b.toString('latin1',0,4)==='RIFF' && b.toString('latin1',8,12)==='WEBP'
      && b.readUInt32LE(4) + 8 === b.length) {
    switch (b.toString('latin1',12,16)) {
      case 'VP8X': return [1+b.readUIntLE(24,3),1+b.readUIntLE(27,3)];
      case 'VP8L': if (b[20]===47) return [1+(b.readUInt32LE(21)&16383),1+((b.readUInt32LE(21)>>>14)&16383)]; break;
      case 'VP8 ': if (b.readUIntLE(23,3)===0x2a019d) return [b.readUInt16LE(26)&16383,b.readUInt16LE(28)&16383];
    }
  }
  if (type === 'jpeg' && b.readUInt16BE(0)===0xffd8 && b.readUInt16BE(b.length-2)===0xffd9) {
    let i=2;
    while (i+9 < b.length && b[i++]===255) {
      while (b[i]===255) i++;
      const marker=b[i++];
      if (i+7>b.length || marker===218) return;
      const length=b.readUInt16BE(i);
      if (length<2 || i+length>b.length) return;
      if ([192,193,194].includes(marker) && length>=8) return [b.readUInt16BE(i+5), b.readUInt16BE(i+3)];
      i+=length;
    }
  }
}

export const musicArtworksRouter = Router();
musicArtworksRouter.use(requireAuth, (req,res,next)=>{
  const {role,permissions}=req.auth.user;
  if (role==='admin' || permissions?.musicPlaylist===true || (permissions?.classicalMusic ?? true)===true) return next();
  return res.status(403).json({message:'No tienes acceso a las utilidades de música.'});
});
musicArtworksRouter.get('/', async (req,res) => {
  const page = Number(req.query.page ?? 0);
  if (!Number.isSafeInteger(page) || page < 0 || page > 1000000) return res.sendStatus(400);
  const {rows} = await pool.query(
    'SELECT id,width,height FROM music_artworks WHERE user_id=$1 ORDER BY created_at DESC,id DESC LIMIT 7 OFFSET $2',
    [req.auth.user.id,page*6]);
  res.set('Cache-Control','private, no-store').json({items:rows.slice(0,6),more:rows.length>6});
});

musicArtworksRouter.post('/', json({limit:'3mb'}), async (req,res) => {
  if (req.body?.owner && req.body.owner !== req.auth.user.id) return res.sendStatus(403);
  const source=req.body?.image;
  const match=typeof source==='string' && /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/i.exec(source);
  const bytes=match && Buffer.from(match[2],'base64');
  const type=match && match[1].toLowerCase();
  const [width,height]=(bytes && dimensions(bytes,type)) || [];
  if (!width || !height || width>512 || height>512 || bytes.length>2097152 || bytes.toString('base64')!==match[2])
    return res.status(400).json({message:'Carátula inválida. Usa PNG, JPEG o WebP de hasta 512 × 512 y 2 MB.'});
  const owner=req.auth.user.id;
  const hash=createHash('sha256').update(bytes).digest('hex');
  const inserted=await pool.query(
    'INSERT INTO music_artworks(id,user_id,image,mime_type,width,height,sha256) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(user_id,sha256) DO NOTHING RETURNING id',
    [randomUUID(),owner,bytes,'image/'+type,width,height,hash]);
  const row=inserted.rows[0] || (await pool.query('SELECT id FROM music_artworks WHERE user_id=$1 AND sha256=$2',[owner,hash])).rows[0];
  res.status(inserted.rowCount ? 201 : 200).json({id:row.id});
});

musicArtworksRouter.get('/:id',async (req,res)=>{
  res.set('Cache-Control','private, no-store');
  const id=req.params.id;
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id)) return res.sendStatus(404);
  const {rows:[row]}=await pool.query('SELECT image,mime_type FROM music_artworks WHERE id=$1 AND user_id=$2',[id,req.auth.user.id]);
  if (!row) return res.status(404).json({message:'Carátula no disponible para esta cuenta.'});
  if (req.query.format==='json') return res.json({image:'data:'+row.mime_type+';base64,'+row.image.toString('base64')});
  res.set('X-Content-Type-Options','nosniff').type(row.mime_type).send(row.image);
});
