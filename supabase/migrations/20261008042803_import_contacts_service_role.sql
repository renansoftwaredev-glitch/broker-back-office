-- The GHL import (the sync worker, which runs as service_role) puts GHL contacts through import_contacts so they are
-- deduplicated by email, then phone, like a CSV import (Task 16). The function was granted to authenticated only, so the
-- worker could not call it. Grant it to service_role as well; anon and authenticated stay as they were.
--
-- The function checks that the client exists (service_role passes: it bypasses row-level security) and takes the same
-- per-client advisory lock as every other import. Which client the worker passes is decided by scopedDb.rpc, which sets
-- p_client_id to the client of the job.

grant execute on function public.import_contacts(bigint, jsonb) to service_role;
