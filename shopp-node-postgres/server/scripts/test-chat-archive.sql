BEGIN;
DO $test$
DECLARE
  test_id bigint;
  original jsonb;
BEGIN
  SELECT LEAST(-1, COALESCE(min(id),0)-1) INTO test_id FROM (
    SELECT min(id) AS id FROM public.chat_messages
    UNION ALL SELECT min(message_id) FROM public.chat_message_archive
  ) ids;
  INSERT INTO public.chat_messages AS m
    (id,user_id,username,author_email,room,text,expires_at,details,shared_playlist)
    SELECT test_id,id,'prueba','test@example.invalid','musica','Prueba de archivo',
           now()-interval '1 minute','{"test":true}'::jsonb,'{"tracks":[]}'::jsonb
    FROM public.app_users LIMIT 1 RETURNING to_jsonb(m) INTO original;
  IF original IS NULL THEN RAISE EXCEPTION 'Se necesita una cuenta existente para la prueba'; END IF;
  BEGIN
    DELETE FROM public.chat_messages WHERE id=test_id AND expires_at < now();
    IF NOT EXISTS (SELECT FROM public.chat_message_archive
       WHERE message_id=test_id AND snapshot=original AND deleted_at IS NOT NULL)
    THEN RAISE EXCEPTION 'Falló DELETE'; END IF;
    RAISE EXCEPTION USING ERRCODE='Z9001', MESSAGE='Revertir la primera prueba';
  EXCEPTION WHEN SQLSTATE 'Z9001' THEN NULL;
  END;
  IF EXISTS (SELECT FROM public.chat_message_archive WHERE message_id=test_id)
    OR NOT EXISTS (SELECT FROM public.chat_messages WHERE id=test_id)
  THEN RAISE EXCEPTION 'Falló la reversión'; END IF;
  UPDATE public.chat_messages SET status='hidden' WHERE id=test_id;
  IF NOT EXISTS (SELECT FROM public.chat_message_archive
      WHERE message_id=test_id AND snapshot=original AND deleted_at IS NULL)
  THEN RAISE EXCEPTION 'Falló la ocultación'; END IF;
  DELETE FROM public.chat_messages WHERE id=test_id;
  IF (SELECT count(*) FROM public.chat_message_archive WHERE message_id=test_id AND deleted_at IS NOT NULL
     AND snapshot = (original || '{"status":"hidden"}'::jsonb)) <> 1
  THEN RAISE EXCEPTION 'Falló el archivo final'; END IF;
  RAISE NOTICE 'OK. Borrado, reversión, ocultación y copia única verificados.';
END;
$test$;
ROLLBACK;
