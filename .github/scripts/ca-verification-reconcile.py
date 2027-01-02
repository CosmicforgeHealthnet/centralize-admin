"""Generate transactional evidence for an exact, existing staging schema.

Only two pinned DDL-only migrations are eligible. Never infer that a migration
ran, replay DDL on live tables, or write a synthetic application timestamp.
"""
import hashlib
import re
import sys

FILES = {
    "20261205_product_action_requests.sql": (
        "8b4002ff0bd69af7d4e408566d53efcbe456cf4edc7a159f5725bde07fcf8ad6",
        ["product_action_requests"]),
    "20261206_hq_verification_inbox.sql": (
        "944e569df5a9330a035f01fdec3688327c0e1c568227284cbfaa285ff1aca212",
        ["hq_verification_cases", "hq_verification_decisions"]),
}

# Deparse in each table's own namespace so FK and index definitions have
# identical qualification. Use actual PostgreSQL parsing, including predicates.
FINGERPRINT = """
CREATE FUNCTION pg_temp.structure(t oid) RETURNS jsonb
LANGUAGE sql STABLE AS $$
 SELECT jsonb_build_array(
  (SELECT jsonb_agg(jsonb_build_array(a.attname,a.atttypid,a.atttypmod,a.attnotnull,
           a.attcollation,a.attidentity,a.attgenerated,pg_get_expr(d.adbin,d.adrelid))
           ORDER BY a.attnum)
   FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
   WHERE a.attrelid=t AND a.attnum>0 AND NOT a.attisdropped),
  (SELECT jsonb_agg(jsonb_build_array(conname,convalidated,pg_get_constraintdef(oid))
           ORDER BY conname) FROM pg_constraint WHERE conrelid=t),
  (SELECT jsonb_agg(jsonb_build_array(replace(replace(pg_get_indexdef(indexrelid),' ON pg_temp.',' ON '),' ON public.',' ON '),indisvalid,
           indisready,indislive) ORDER BY pg_get_indexdef(indexrelid))
   FROM pg_index WHERE indrelid=t))
$$;
"""


# pg_dump emits PostgreSQL's deparsed definitions. On restore, for example,
# ARRAY[...]::text[] can become ARRAY[element::text,...]. Reparse ONLY the
# pinned temporary reference objects on the scratch database. No broad text
# substitutions or relaxation of the target comparison.
RESTORED_REFERENCE = """
DO $restore$
DECLARE ref record;
BEGIN
 FOR ref IN SELECT conrelid::regclass AS parent, conname, pg_get_constraintdef(oid) AS ddl
            FROM pg_constraint WHERE connamespace=pg_my_temp_schema() AND contype='c' LOOP
   EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I, ADD CONSTRAINT %I %s',
                  ref.parent, ref.conname, ref.conname, ref.ddl);
 END LOOP;
 FOR ref IN SELECT indexrelid::regclass AS idx, pg_get_indexdef(indexrelid) AS ddl
            FROM pg_index JOIN pg_class ON oid=indrelid
            WHERE relnamespace=pg_my_temp_schema() AND indpred IS NOT NULL LOOP
   EXECUTE format('DROP INDEX %s', ref.idx);
   EXECUTE ref.ddl;
 END LOOP;
END $restore$;
"""


def generate(file, checksum, run, body, mode="target"):
    if mode not in ("target", "restore", "check"):
        raise ValueError("invalid verification mode")
    pinned, tables = FILES[file]
    body = body.replace("\r\n", "\n")
    if (checksum != pinned or hashlib.sha256(body.encode()).hexdigest() != pinned
            or not re.fullmatch(r"[0-9TZ-]+", run)):
        raise ValueError("unapproved reconciliation input")
    enum = r"""^ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS '([A-Z_]+)';$"""
    labels = re.findall(enum, body, re.M)
    if not labels:
        raise ValueError("missing audit events")
    shadow = re.sub(enum, "", body, flags=re.M).replace("CREATE TABLE ", "CREATE TEMP TABLE ")
    names = ", ".join("public." + t for t in tables)
    return f"""
SET LOCAL lock_timeout='5s';
SET LOCAL search_path=pg_catalog,pg_temp;
LOCK TABLE {names} IN SHARE UPDATE EXCLUSIVE MODE;
LOCK TABLE public.social_manual_migrations IN SHARE ROW EXCLUSIVE MODE;
{shadow}
{RESTORED_REFERENCE if mode == "restore" else ""}
{FINGERPRINT}
DO $check$
DECLARE n text; actual oid; expected jsonb;
BEGIN
 IF EXISTS (SELECT 1 FROM public.social_manual_migrations WHERE file='{file}')
 OR EXISTS (SELECT 1 FROM unnest(ARRAY{labels}) x
            WHERE NOT EXISTS (SELECT 1 FROM pg_enum WHERE enumtypid='public."AuditAction"'::regtype AND enumlabel=x))
 THEN RAISE EXCEPTION 'ledger changed or audit events missing'; END IF;
 FOREACH n IN ARRAY ARRAY{tables} LOOP
   actual := ('public.'||n)::regclass;
   IF NOT EXISTS (SELECT 1 FROM pg_class WHERE oid=actual AND relkind='r'
         AND relpersistence='p' AND NOT relrowsecurity AND NOT relispartition AND NOT relhasrules)
      OR EXISTS (SELECT 1 FROM pg_inherits WHERE inhrelid=actual OR inhparent=actual)
      OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid=actual AND (NOT tgisinternal OR tgenabled <> 'O'))
   THEN RAISE EXCEPTION 'unsupported relation %', n; END IF;
   PERFORM set_config('search_path','pg_catalog,pg_temp',true);
   expected := pg_temp.structure(('pg_temp.'||n)::regclass);
   PERFORM set_config('search_path','pg_catalog,public,pg_temp',true);
   IF expected IS DISTINCT FROM pg_temp.structure(actual)
   THEN RAISE EXCEPTION 'schema mismatch for %', n; END IF;
 END LOOP;
END $check$;
SET LOCAL search_path=pg_catalog,pg_temp;
""" + ("" if mode == "check" else f"""
CREATE TABLE IF NOT EXISTS public.ca_verified_baselines (
 file text PRIMARY KEY, sha256 text NOT NULL, verified_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 verified_by text NOT NULL DEFAULT current_user, run_id text NOT NULL, method text NOT NULL);
INSERT INTO public.ca_verified_baselines(file,sha256,run_id,method)
 VALUES ('{file}','{pinned}','{run}','exact-postgresql-schema-v1');
""")


if __name__ == "__main__":
    if len(sys.argv) not in (4, 5):
        raise ValueError("invalid arguments")
    print(generate(*sys.argv[1:4], sys.stdin.read(), *sys.argv[4:]))
