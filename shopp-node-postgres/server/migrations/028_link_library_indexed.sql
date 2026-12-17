-- Keep the legacy snapshot intact for old clients and backups. Index each
-- individual record for browsing. Ordinality preserves even duplicate IDs.
CREATE FUNCTION library_text(value text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT lower(regexp_replace(normalize(coalesce(value, ''), NFD), U&'[\0300-\036f]', '', 'g'))
$$;

CREATE FUNCTION library_date(value text) RETURNS double precision
LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE AS $$
BEGIN
  IF value IS NULL OR length(value) > 40 OR value !~ '^[+-]?[0-9]+([.][0-9]+)?([eE][+-]?[0-9]+)?$' THEN
    RETURN 0;
  END IF;
  RETURN value::double precision;
EXCEPTION WHEN numeric_value_out_of_range OR invalid_text_representation THEN
  RETURN 0;
END;
$$;

CREATE TABLE link_library_folders (
  owner_id text NOT NULL REFERENCES link_libraries(owner_id) ON DELETE CASCADE,
  ordinal bigint NOT NULL,
  item jsonb NOT NULL,
  PRIMARY KEY (owner_id, ordinal)
);

CREATE TABLE link_library_links (
  owner_id text NOT NULL REFERENCES link_libraries(owner_id) ON DELETE CASCADE,
  ordinal bigint NOT NULL,
  item jsonb NOT NULL,
  link_id text GENERATED ALWAYS AS (item->>'_id') STORED,
  folder_id text GENERATED ALWAYS AS (item->>'folderId') STORED,
  link_type text GENERATED ALWAYS AS (item->>'linkType') STORED,
  archived boolean GENERATED ALWAYS AS (coalesce(item->>'status' = 'archived', false)) STORED,
  favorite boolean GENERATED ALWAYS AS (coalesce(item->'favorite' = 'true'::jsonb, false)) STORED,
  created_at double precision GENERATED ALWAYS AS (library_date(item->>'createdAt')) STORED,
  published_at double precision GENERATED ALWAYS AS (
    coalesce(nullif(library_date(item->>'publishedAt'), 0), library_date(item->>'createdAt'))
  ) STORED,
  PRIMARY KEY(owner_id, ordinal)
);

CREATE INDEX library_links_id_idx ON link_library_links(owner_id, link_id);
CREATE INDEX library_links_url_idx ON link_library_links(owner_id, (md5(item->>'normalizedUrl')));
CREATE INDEX library_links_published_idx ON link_library_links(owner_id, published_at DESC, ordinal) WHERE NOT archived;
CREATE INDEX library_links_created_idx ON link_library_links(owner_id, created_at DESC, ordinal) WHERE NOT archived;
CREATE INDEX library_links_folder_idx ON link_library_links(owner_id, folder_id, published_at DESC, ordinal) WHERE NOT archived;
CREATE INDEX library_links_favorite_idx ON link_library_links(owner_id, published_at DESC, ordinal) WHERE favorite AND NOT archived;

-- Legacy PUTs and imports update the projection in the same transaction.
-- Lock taken for CREATE TRIGGER prevents a legacy write missing the backfill.
CREATE FUNCTION sync_link_library_index() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- The new single-link API updates its row itself, in the same transaction.
  IF current_setting('shopp.library_direct_write', true) = 'on' THEN
    RETURN NEW;
  END IF;
  DELETE FROM link_library_folders WHERE owner_id = NEW.owner_id;
  INSERT INTO link_library_folders (owner_id, ordinal, item)
    SELECT NEW.owner_id, n-1, item
    FROM jsonb_array_elements(NEW.document->'folders') WITH ORDINALITY AS x(item,n);
  DELETE FROM link_library_links WHERE owner_id = NEW.owner_id;
  INSERT INTO link_library_links (owner_id, ordinal, item)
    SELECT NEW.owner_id, n-1, item
    FROM jsonb_array_elements(NEW.document->'links') WITH ORDINALITY AS x(item,n);
  RETURN NEW;
END;
$$;

CREATE TRIGGER link_library_index_sync
AFTER INSERT OR UPDATE OF document ON link_libraries
FOR EACH ROW EXECUTE FUNCTION sync_link_library_index();

INSERT INTO link_library_folders (owner_id, ordinal, item)
SELECT l.owner_id, x.n-1, x.item
FROM link_libraries l
CROSS JOIN LATERAL jsonb_array_elements(l.document->'folders') WITH ORDINALITY AS x(item,n);

INSERT INTO link_library_links (owner_id, ordinal, item)
SELECT l.owner_id, x.n-1, x.item
FROM link_libraries l
CROSS JOIN LATERAL jsonb_array_elements(l.document->'links') WITH ORDINALITY AS x(item,n);
