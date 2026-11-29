-- Private source-file read path for company media worker jobs.
-- This is a branch-only migration; do not apply to production without review/approval.

CREATE OR REPLACE FUNCTION public.read_company_artifact_files_for_media_worker(p_task_id integer)
RETURNS TABLE(path text, content text, mime_type text, size_bytes integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'autopolis_private'
AS $function$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role required for private media source bundle';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.tasks
    WHERE id = p_task_id AND company_id IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Company task not found';
  END IF;

  RETURN QUERY
  SELECT f.path, f.content, f.mime_type, octet_length(f.content)::integer
  FROM autopolis_private.company_deliverable_files f
  WHERE f.task_id = p_task_id
  ORDER BY f.path;
END;
$function$;

REVOKE ALL ON FUNCTION public.read_company_artifact_files_for_media_worker(integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.read_company_artifact_files_for_media_worker(integer)
  TO service_role;
