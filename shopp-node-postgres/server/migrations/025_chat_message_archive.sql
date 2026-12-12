-- Sin FK al original ni al usuario para sobrevivir al borrado en cascada.
CREATE TABLE public.chat_message_archive (
  message_id BIGINT PRIMARY KEY,
  room TEXT NOT NULL,
  archived_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  deleted_at TIMESTAMPTZ,
  snapshot JSONB NOT NULL
);
CREATE INDEX chat_message_archive_room_time_idx
  ON public.chat_message_archive (room, archived_at DESC);
REVOKE ALL ON public.chat_message_archive FROM PUBLIC;

CREATE FUNCTION public.archive_chat_message() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog
AS $archive$
BEGIN
  IF TG_OP = 'DELETE' THEN
    INSERT INTO public.chat_message_archive (message_id, room, deleted_at, snapshot)
    VALUES (OLD.id, OLD.room, clock_timestamp(), to_jsonb(OLD))
    ON CONFLICT (message_id) DO UPDATE
      SET deleted_at = EXCLUDED.deleted_at,
          room = EXCLUDED.room,
          snapshot = EXCLUDED.snapshot;
    RETURN OLD;
  END IF;

  INSERT INTO public.chat_message_archive (message_id, room, snapshot)
  VALUES (OLD.id, OLD.room, to_jsonb(OLD))
  ON CONFLICT (message_id) DO UPDATE
    SET room = EXCLUDED.room, snapshot = EXCLUDED.snapshot, deleted_at = NULL;
  RETURN NEW;
END;
$archive$;

CREATE TRIGGER archive_chat_before_delete
BEFORE DELETE ON public.chat_messages
FOR EACH ROW EXECUTE FUNCTION public.archive_chat_message();

CREATE TRIGGER archive_chat_before_hide
BEFORE UPDATE OF status ON public.chat_messages
FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'hidden')
EXECUTE FUNCTION public.archive_chat_message();
